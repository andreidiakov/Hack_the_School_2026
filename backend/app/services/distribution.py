"""Распределение работ между ассистентами.

Правила (решение из модели данных):
- работу получает ассистент с наименьшей нагрузкой по этому заданию;
- пропускаем того, кто проверял этого студента в прошлом задании курса (чередование);
- пропускаем тех, кто упёрся в лимит на задание;
- при равенстве — случайный выбор;
- работы, сданные после дедлайна, распределяются по тем же правилам при следующем проходе.
"""
import random

from ..db import exe, now_iso, q, q1


def reviewer_pool(course_id, conn=None):
    for role in ("assistant", "senior_assistant", "teacher"):
        rows = q("SELECT id, full_name FROM course_members WHERE course_id = ? AND role = ? AND is_active = 1 "
                 "ORDER BY id", (course_id, role), conn=conn)
        if rows:
            return rows
    return []


def previous_reviewer(student_id, assignment_id, conn=None):
    """Кто проверял студента в последнем другом задании курса."""
    r = q1("""SELECT r.reviewer_id FROM reviews r
              JOIN submissions s ON s.id = r.submission_id
              JOIN assignments a ON a.id = s.assignment_id
              WHERE s.student_id = ? AND s.assignment_id <> ? AND r.kind = 'primary'
              ORDER BY a.submission_deadline DESC, r.assigned_at DESC LIMIT 1""",
           (student_id, assignment_id), conn=conn)
    return r["reviewer_id"] if r else None


def distribute_assignment(assignment_id, conn=None, rng=random):
    """Назначает проверяющих всем работам задания в статусе submitted. Возвращает (назначено, осталось)."""
    a = q1("SELECT * FROM assignments WHERE id = ?", (assignment_id,), conn=conn)
    if not a or a["status"] == "draft":
        return 0, 0
    subs = q("SELECT id, student_id FROM submissions WHERE assignment_id = ? AND status = 'submitted' "
             "ORDER BY submitted_at, id", (assignment_id,), conn=conn)
    if not subs:
        return 0, 0
    pool = reviewer_pool(a["course_id"], conn=conn)
    if not pool:
        return 0, len(subs)
    ids = [m["id"] for m in pool]
    limits = {r["member_id"]: r["max_submissions"] for r in
              q("SELECT member_id, max_submissions FROM assistant_limits WHERE assignment_id = ?",
                (assignment_id,), conn=conn)}
    load = {i: 0 for i in ids}
    for r in q("""SELECT r.reviewer_id, COUNT(*) n FROM reviews r JOIN submissions s ON s.id = r.submission_id
                  WHERE s.assignment_id = ? AND r.kind = 'primary' GROUP BY r.reviewer_id""",
               (assignment_id,), conn=conn):
        if r["reviewer_id"] in load:
            load[r["reviewer_id"]] = r["n"]
    assigned = 0
    now = now_iso()
    for s in subs:
        free = [i for i in ids if limits.get(i) is None or load[i] < limits[i]]
        if not free:
            break
        prev = previous_reviewer(s["student_id"], assignment_id, conn=conn)
        candidates = [i for i in free if i != prev] or free
        low = min(load[i] for i in candidates)
        pick = rng.choice([i for i in candidates if load[i] == low])
        exe("INSERT INTO reviews (submission_id, reviewer_id, kind, status, assigned_by, assigned_at) "
            "VALUES (?, ?, 'primary', 'assigned', NULL, ?)", (s["id"], pick, now), conn=conn)
        exe("UPDATE submissions SET status = 'awaiting_review' WHERE id = ?", (s["id"],), conn=conn)
        load[pick] += 1
        assigned += 1
    return assigned, len(subs) - assigned


def tick(conn):
    """Проход планировщика: распределить работы всех заданий, у которых прошёл дедлайн сдачи."""
    total = 0
    for a in q("""SELECT DISTINCT a.id FROM assignments a JOIN submissions s ON s.assignment_id = a.id
                  WHERE a.status <> 'draft' AND a.submission_deadline <= ? AND s.status = 'submitted'""",
               (now_iso(), conn=conn):
        n, _ = distribute_assignment(a["id"], conn=conn)
        total += n
    return total
