"""Распределение работ между ассистентами (алгоритм Priority + Rules).

Правила:
- соблюдаем жёсткие лимиты на задание (assistant_limits.max_submissions);
- балансируем заполненность квоты (load / max_submissions);
- штрафуем повторную проверку одного и того же студента в рамках курса;
- мягко штрафуем концентрацию студентов из одной учебной группы;
- поддерживаем исключение ассистента и ручное переназначение работ.
"""
import random
from collections import Counter

from ..db import exe, now_iso, q, q1

REPEAT_STUDENT_PENALTY = 0.15
GROUP_CONCENTRATION_PENALTY = 0.10
DEFAULT_LIMIT_FALLBACK = 20


def reviewer_pool(course_id, conn=None):
    """Возвращает активных проверяющих курса (ассистентов и старших)."""
    rows = q(
        """SELECT id, full_name, role
           FROM course_members
           WHERE course_id = ?
             AND role IN ('assistant', 'senior_assistant')
             AND is_active = 1
           ORDER BY id""",
        (course_id,),
        conn=conn,
    )
    if rows:
        return rows
    return q(
        """SELECT id, full_name, role
           FROM course_members
           WHERE course_id = ? AND role = 'teacher' AND is_active = 1
           ORDER BY id""",
        (course_id,),
        conn=conn,
    )


def _get_student_history(course_id, assignment_id, conn=None):
    """Сколько раз каждый ТА проверял студента в других заданиях курса."""
    rows = q(
        """SELECT s.student_id, r.reviewer_id, COUNT(*) AS cnt
           FROM reviews r
           JOIN submissions s ON s.id = r.submission_id
           JOIN assignments a ON a.id = s.assignment_id
           WHERE a.course_id = ?
             AND s.assignment_id <> ?
             AND r.kind = 'primary'
           GROUP BY s.student_id, r.reviewer_id""",
        (course_id, assignment_id),
        conn=conn,
    )
    history = {}
    for r in rows:
        history.setdefault(r["student_id"], Counter())[r["reviewer_id"]] = r["cnt"]
    return history


def _get_group_stats(course_id, conn=None):
    """Группы студентов и статистика проверок по группам (если есть в БД)."""
    try:
        try:  # рабочая схема: группа — отдельная таблица course_groups
            member_rows = q(
                """SELECT cm.id, g.name AS group_name FROM course_members cm
                   LEFT JOIN course_groups g ON g.id = cm.group_id
                   WHERE cm.course_id = ?""",
                (course_id,),
                conn=conn,
            )
        except Exception:  # упрощённая схема (тесты): название группы прямо в course_members
            member_rows = q(
                "SELECT id, group_name FROM course_members WHERE course_id = ?",
                (course_id,),
                conn=conn,
            )
        student_group = {
            r["id"]: r["group_name"] for r in member_rows if r["group_name"]
        }
        if not student_group:
            return {}, {}, Counter()

        rev_rows = q(
            """SELECT r.reviewer_id, s.student_id
               FROM reviews r
               JOIN submissions s ON s.id = r.submission_id
               JOIN assignments a ON a.id = s.assignment_id
               WHERE a.course_id = ? AND r.kind = 'primary'""",
            (course_id,),
            conn=conn,
        )
        ta_group_counts = {}
        ta_total_counts = Counter()
        for r in rev_rows:
            rid = r["reviewer_id"]
            grp = student_group.get(r["student_id"])
            ta_total_counts[rid] += 1
            if grp:
                ta_group_counts.setdefault(rid, Counter())[grp] += 1
        return student_group, ta_group_counts, ta_total_counts
    except Exception:
        return {}, {}, Counter()


def _pick_best_reviewer(
    candidates,
    student_id,
    load,
    limits,
    student_history,
    student_group,
    ta_group_counts,
    ta_total_counts,
    rng=random,
):
    """Выбирает проверяющего по скоринговой функции Priority + Rules."""
    scored = []
    grp = student_group.get(student_id)

    for rid in candidates:
        cap = limits.get(rid) or DEFAULT_LIMIT_FALLBACK
        quota_ratio = load[rid] / max(1, cap)
        past_checks = student_history.get(student_id, {}).get(rid, 0)
        repeat_pen = past_checks * REPEAT_STUDENT_PENALTY

        group_pen = 0.0
        if grp:
            total_works = max(1, ta_total_counts[rid])
            grp_works = ta_group_counts.get(rid, {}).get(grp, 0)
            group_pen = (grp_works / total_works) * GROUP_CONCENTRATION_PENALTY

        score = quota_ratio + repeat_pen + group_pen
        scored.append((score, rid))

    min_score = min(s for s, _ in scored)
    best = [rid for s, rid in scored if abs(s - min_score) < 1e-9]
    return rng.choice(best)


def distribute_assignment(assignment_id, conn=None, rng=random):
    """Назначает проверяющих работам задания. Возвращает (назначено, осталось)."""
    a = q1("SELECT * FROM assignments WHERE id = ?", (assignment_id,), conn=conn)
    if not a or a["status"] == "draft":
        return 0, 0

    subs = q(
        """SELECT id, student_id FROM submissions
           WHERE assignment_id = ? AND status = 'submitted'
           ORDER BY submitted_at, id""",
        (assignment_id,),
        conn=conn,
    )
    if not subs:
        return 0, 0

    pool = reviewer_pool(a["course_id"], conn=conn)
    if not pool:
        return 0, len(subs)

    ids = [m["id"] for m in pool]
    limit_rows = q(
        """SELECT member_id, max_submissions
           FROM assistant_limits
           WHERE assignment_id = ?""",
        (assignment_id,),
        conn=conn,
    )
    limits = {r["member_id"]: r["max_submissions"] for r in limit_rows}

    load = {i: 0 for i in ids}
    load_rows = q(
        """SELECT r.reviewer_id, COUNT(*) n
           FROM reviews r
           JOIN submissions s ON s.id = r.submission_id
           WHERE s.assignment_id = ? AND r.kind = 'primary'
           GROUP BY r.reviewer_id""",
        (assignment_id,),
        conn=conn,
    )
    for r in load_rows:
        if r["reviewer_id"] in load:
            load[r["reviewer_id"]] = r["n"]

    st_hist = _get_student_history(a["course_id"], assignment_id, conn=conn)
    st_grp, ta_grp_cnt, ta_tot_cnt = _get_group_stats(a["course_id"], conn=conn)

    assigned = 0
    now = now_iso()

    for s in subs:
        free = [i for i in ids if limits.get(i) is None or load[i] < limits[i]]
        if not free:
            break

        pick = _pick_best_reviewer(
            candidates=free,
            student_id=s["student_id"],
            load=load,
            limits=limits,
            student_history=st_hist,
            student_group=st_grp,
            ta_group_counts=ta_grp_cnt,
            ta_total_counts=ta_tot_cnt,
            rng=rng,
        )

        exe(
            """INSERT INTO reviews
               (submission_id, reviewer_id, kind, status, assigned_by, assigned_at)
               VALUES (?, ?, 'primary', 'assigned', NULL, ?)""",
            (s["id"], pick, now),
            conn=conn,
        )
        exe(
            "UPDATE submissions SET status = 'awaiting_review' WHERE id = ?",
            (s["id"],),
            conn=conn,
        )

        load[pick] += 1
        st_hist.setdefault(s["student_id"], Counter())[pick] += 1
        ta_tot_cnt[pick] += 1
        grp = st_grp.get(s["student_id"])
        if grp:
            ta_grp_cnt.setdefault(pick, Counter())[grp] += 1

        assigned += 1

    return assigned, len(subs) - assigned


def exclude_assistant_and_redistribute(
    course_id, reviewer_id, assignment_id=None, conn=None, rng=random
):
    """Исключает ТА и равномерно перераспределяет его непроверенные работы."""
    exe(
        "UPDATE course_members SET is_active = 0 WHERE id = ? AND course_id = ?",
        (reviewer_id, course_id),
        conn=conn,
    )

    query = """
        SELECT r.id AS review_id, r.submission_id, s.assignment_id
        FROM reviews r
        JOIN submissions s ON s.id = r.submission_id
        JOIN assignments a ON a.id = s.assignment_id
        WHERE a.course_id = ?
          AND r.reviewer_id = ?
          AND r.kind = 'primary'
          AND r.status = 'assigned'
    """
    params = [course_id, reviewer_id]
    if assignment_id is not None:
        query += " AND s.assignment_id = ?"
        params.append(assignment_id)

    orphaned = q(query, tuple(params), conn=conn)
    if not orphaned:
        return 0

    assignments_to_run = set()
    for row in orphaned:
        exe("DELETE FROM reviews WHERE id = ?", (row["review_id"],), conn=conn)
        exe(
            "UPDATE submissions SET status = 'submitted' WHERE id = ?",
            (row["submission_id"],),
            conn=conn,
        )
        assignments_to_run.add(row["assignment_id"])

    total_reassigned = 0
    for aid in sorted(assignments_to_run):
        n, _ = distribute_assignment(aid, conn=conn, rng=rng)
        total_reassigned += n
    return total_reassigned


def reassign_student_reviews(
    course_id,
    student_id,
    mode="even",
    target_reviewer_id=None,
    assigned_by=None,
    conn=None,
    rng=random,
):
    """Переназначает непроверенные работы студента ('even' или 'specific')."""
    reviews = q(
        """SELECT r.id AS review_id,
                  r.reviewer_id AS old_reviewer_id,
                  s.assignment_id
           FROM reviews r
           JOIN submissions s ON s.id = r.submission_id
           JOIN assignments a ON a.id = s.assignment_id
           WHERE a.course_id = ?
             AND s.student_id = ?
             AND r.kind = 'primary'
             AND r.status = 'assigned'""",
        (course_id, student_id),
        conn=conn,
    )
    if not reviews:
        return 0

    now = now_iso()
    count = 0

    for rev in reviews:
        if mode == "specific" and target_reviewer_id:
            exe(
                """UPDATE reviews
                   SET reviewer_id = ?, assigned_by = ?, assigned_at = ?
                   WHERE id = ?""",
                (target_reviewer_id, assigned_by, now, rev["review_id"]),
                conn=conn,
            )
            count += 1
        elif mode == "even":
            pool = [
                m["id"]
                for m in reviewer_pool(course_id, conn=conn)
                if m["id"] != rev["old_reviewer_id"]
            ]
            if not pool:
                continue

            limit_rows = q(
                """SELECT member_id, max_submissions
                   FROM assistant_limits
                   WHERE assignment_id = ?""",
                (rev["assignment_id"],),
                conn=conn,
            )
            limits = {r["member_id"]: r["max_submissions"] for r in limit_rows}

            load = {i: 0 for i in pool}
            load_rows = q(
                """SELECT r.reviewer_id, COUNT(*) n
                   FROM reviews r
                   JOIN submissions s ON s.id = r.submission_id
                   WHERE s.assignment_id = ? AND r.kind = 'primary'
                   GROUP BY r.reviewer_id""",
                (rev["assignment_id"],),
                conn=conn,
            )
            for r in load_rows:
                if r["reviewer_id"] in load:
                    load[r["reviewer_id"]] = r["n"]

            st_hist = _get_student_history(
                course_id, rev["assignment_id"], conn=conn
            )
            st_grp, ta_grp_cnt, ta_tot_cnt = _get_group_stats(
                course_id, conn=conn
            )

            pick = _pick_best_reviewer(
                candidates=pool,
                student_id=student_id,
                load=load,
                limits=limits,
                student_history=st_hist,
                student_group=st_grp,
                ta_group_counts=ta_grp_cnt,
                ta_total_counts=ta_tot_cnt,
                rng=rng,
            )
            exe(
                """UPDATE reviews
                   SET reviewer_id = ?, assigned_by = ?, assigned_at = ?
                   WHERE id = ?""",
                (pick, assigned_by, now, rev["review_id"]),
                conn=conn,
            )
            count += 1

    return count


def tick(conn):
    """Планировщик-подстраховка: распределяет всё, что осталось без проверяющего
    (например, не хватило лимитов или в курсе ещё не было ассистентов)."""
    total = 0
    rows = q(
        """SELECT DISTINCT a.id
           FROM assignments a
           JOIN submissions s ON s.assignment_id = a.id
           WHERE a.status <> 'draft'
             AND s.status = 'submitted'""",
        (),
        conn=conn,
    )
    for a in rows:
        n, _ = distribute_assignment(a["id"], conn=conn)
        total += n
    return total
