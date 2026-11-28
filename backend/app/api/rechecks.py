import random

from ..auth import login_required
from ..db import exe, now_iso, q, q1
from ..errors import bad, not_found
from ..perm import STAFF, need_manager, need_rechecker
from ..services.notify import notify_member
from . import body, bp
from .assignments import criteria_of
from .common import review_full, submission_row
from .courses import course_or_404

REASONS = ("manual", "stats", "random", "signal")


@bp.post("/courses/<int:course_id>/rechecks")
@login_required
def create_rechecks(course_id):
    course_or_404(course_id)
    me = need_rechecker(course_id)
    d = body()
    reason = d.get("reason") or "manual"
    if reason not in REASONS:
        bad("Неизвестное основание")
    target = q1("SELECT * FROM course_members WHERE id = ? AND course_id = ? AND is_active = 1",
                (d.get("reviewer_member_id"), course_id))
    if not target or target["role"] not in STAFF:
        bad("Выберите второго проверяющего из сотрудников курса")
    ids = d.get("submission_ids") or []
    if d.get("from_reviewer_member_id"):  # выборка из статистики: N случайных проверенных работ ассистента
        try:
            count = max(1, min(50, int(d.get("count") or 3)))
        except (TypeError, ValueError):
            bad("Количество — целое число")
        cond, args = "", [course_id, d["from_reviewer_member_id"]]
        if d.get("assignment_id"):
            cond = "AND a.id = ?"
            args.append(d["assignment_id"])
        pool = [r["id"] for r in q(f"""SELECT s.id FROM reviews r JOIN submissions s ON s.id = r.submission_id
                                       JOIN assignments a ON a.id = s.assignment_id
                                       WHERE a.course_id = ? AND r.reviewer_id = ? AND r.kind = 'primary'
                                         AND r.status = 'done' {cond}
                                         AND NOT EXISTS (SELECT 1 FROM rechecks rc WHERE rc.submission_id = s.id)""",
                                    tuple(args))]
        random.shuffle(pool)
        ids = pool[:count]
        if not ids:
            bad("У этого проверяющего нет работ, которые ещё не перепроверяли")
    if not ids:
        bad("Выберите работы для перепроверки")
    created, problems = [], []
    now = now_iso()
    for sid in ids:
        s = q1("""SELECT s.*, a.course_id, a.title, st.full_name AS student FROM submissions s
                  JOIN assignments a ON a.id = s.assignment_id JOIN course_members st ON st.id = s.student_id
                  WHERE s.id = ?""", (sid,))
        if not s or s["course_id"] != course_id:
            problems.append(f"Работа {sid} не найдена в курсе")
            continue
        first = q1("SELECT * FROM reviews WHERE submission_id = ? AND kind = 'primary' AND status = 'done'", (sid,))
        if not first:
            problems.append(f"{s['student']}, «{s['title']}»: основная проверка ещё не завершена")
            continue
        if q1("SELECT 1 FROM rechecks WHERE submission_id = ? AND approved_at IS NULL", (sid,)):
            problems.append(f"{s['student']}, «{s['title']}»: перепроверка уже идёт")
            continue
        if first["reviewer_id"] == target["id"]:
            problems.append(f"{s['student']}, «{s['title']}»: {target['full_name']} проверял(а) эту работу первым")
            continue
        rid = exe("INSERT INTO reviews (submission_id, reviewer_id, kind, status, assigned_by, assigned_at) "
                  "VALUES (?, ?, 'recheck', 'assigned', ?, ?)", (sid, target["id"], me["id"], now))
        rc = exe("INSERT INTO rechecks (submission_id, first_review_id, second_review_id, initiated_by, reason) "
                 "VALUES (?, ?, ?, ?, ?)", (sid, first["id"], rid, me["id"], reason))
        exe("UPDATE submissions SET status = 'rechecking' WHERE id = ?", (sid,))
        created.append(rc)
    if created:
        notify_member(target["id"], "recheck_assigned", f"Вам назначены перепроверки: {len(created)}",
                      f"#/c/{course_id}/queue")
    return {"created": len(created), "problems": problems}


def _recheck_rows(course_id):
    return q("""SELECT rc.*, s.final_score AS current_score, s.assignment_id, a.title AS assignment_title,
                       a.max_score, st.full_name AS student, g.name AS group_name,
                       r1.score AS first_score, m1.full_name AS first_reviewer,
                       r2.score AS second_score, r2.status AS second_status, r2.reviewer_id AS second_reviewer_id,
                       m2.full_name AS second_reviewer, mi.full_name AS initiated_by_name, ma.full_name AS approved_by_name
                FROM rechecks rc
                JOIN submissions s ON s.id = rc.submission_id
                JOIN assignments a ON a.id = s.assignment_id
                JOIN course_members st ON st.id = s.student_id
                LEFT JOIN course_groups g ON g.id = st.group_id
                JOIN reviews r1 ON r1.id = rc.first_review_id JOIN course_members m1 ON m1.id = r1.reviewer_id
                JOIN reviews r2 ON r2.id = rc.second_review_id JOIN course_members m2 ON m2.id = r2.reviewer_id
                JOIN course_members mi ON mi.id = rc.initiated_by
                LEFT JOIN course_members ma ON ma.id = rc.approved_by
                WHERE a.course_id = ? ORDER BY rc.approved_at IS NOT NULL, rc.id DESC""", (course_id,))


@bp.get("/courses/<int:course_id>/rechecks")
@login_required
def list_rechecks(course_id):
    course_or_404(course_id)
    me = need_rechecker(course_id)
    items = _recheck_rows(course_id)
    for it in items:
        blind = it["second_reviewer_id"] == me["id"] and it["second_status"] != "done"
        if blind:  # второй проверяющий не видит первую оценку, пока не закончит
            it["first_score"] = None
            it["current_score"] = None
        it["state"] = "approved" if it["approved_at"] else ("ready" if it["second_status"] == "done" else "waiting")
    return {"items": items}


@bp.get("/rechecks/<int:rc_id>")
@login_required
def get_recheck(rc_id):
    rc = q1("SELECT * FROM rechecks WHERE id = ?", (rc_id,))
    if not rc:
        not_found("Перепроверка не найдена")
    s = submission_row(rc["submission_id"])
    me = need_rechecker(s["course_id"])
    first = review_full(rc["first_review_id"])
    second = review_full(rc["second_review_id"])
    blind = second["reviewer_id"] == me["id"] and second["status"] != "done"
    if blind:
        first = None
    return {"recheck": rc, "first": first, "second": second, "blind": blind,
            "criteria": criteria_of(s["assignment_id"], include_inactive=True),
            "submission": {"id": s["id"], "student": s["student"], "group_name": s["group_name"],
                           "final_score": None if blind else s["final_score"], "status": s["status"],
                           "assignment_title": s["assignment_title"], "max_score": s["max_score"],
                           "grading_format": s["grading_format"]},
            "can_approve": me["role"] in ("teacher", "senior_assistant") and second["status"] == "done"
                           and not rc["approved_at"]}


@bp.post("/rechecks/<int:rc_id>/approve")
@login_required
def approve_recheck(rc_id):
    rc = q1("SELECT * FROM rechecks WHERE id = ?", (rc_id,))
    if not rc:
        not_found("Перепроверка не найдена")
    s = submission_row(rc["submission_id"])
    me = need_manager(s["course_id"])
    if rc["approved_at"]:
        bad("Итоговая оценка уже утверждена")
    second = q1("SELECT * FROM reviews WHERE id = ?", (rc["second_review_id"],))
    if second["status"] != "done":
        bad("Второй проверяющий ещё не закончил")
    d = body()
    try:
        final = round(float(d.get("final_score")), 2)
    except (TypeError, ValueError):
        bad("Итоговая оценка — число")
    if not 0 <= final <= s["max_score"]:
        bad(f"Оценка — от 0 до {s['max_score']:g}")
    note = (d.get("comment") or "").strip()
    now = now_iso()
    exe("UPDATE rechecks SET final_score = ?, approved_by = ?, approved_at = ? WHERE id = ?",
        (final, me["id"], now, rc_id))
    exe("""INSERT INTO grade_changes (submission_id, old_score, new_score, reason, source, author_id)
           VALUES (?, ?, ?, ?, 'recheck', ?)""",
        (s["id"], s["final_score"], final, "Перепроверка" + (f": {note}" if note else ""), me["id"]))
    pending = q1("SELECT 1 FROM rechecks WHERE submission_id = ? AND approved_at IS NULL", (s["id"],))
    exe("UPDATE submissions SET final_score = ?, status = ? WHERE id = ?",
        (final, "rechecking" if pending else "reviewed", s["id"]))
    if s["final_score"] is None or abs(final - s["final_score"]) > 1e-9:
        notify_member(s["student_id"], "submission_reviewed",
                      f"После перепроверки оценка за «{s['assignment_title']}»: {final:g} из {s['max_score']:g}",
                      f"#/c/{s['course_id']}/s/{s['id']}")
    return {"ok": True}
