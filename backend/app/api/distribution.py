from flask import g

from ..auth import login_required
from ..db import exe, now_iso, q, q1
from ..errors import bad, not_found
from ..perm import STAFF, need_manager
from ..services.distribution import distribute_assignment, reviewer_pool
from ..services.notify import notify_member
from . import body, bp
from .assignments import assignment_or_404


@bp.post("/assignments/<int:aid>/distribute")
@login_required
def distribute_now(aid):
    a = assignment_or_404(aid)
    need_manager(a["course_id"])
    if a["status"] == "draft":
        bad("Сначала опубликуйте задание")
    assigned, left = distribute_assignment(aid)
    return {"assigned": assigned, "left": left}


@bp.get("/assignments/<int:aid>/distribution")
@login_required
def distribution(aid):
    a = assignment_or_404(aid)
    need_manager(a["course_id"])
    pool_ids = {m["id"] for m in reviewer_pool(a["course_id"])}
    rows = q("""SELECT cm.id AS member_id, cm.full_name, cm.role, l.max_submissions AS max_limit,
                       (SELECT COUNT(*) FROM reviews r JOIN submissions s ON s.id = r.submission_id
                        WHERE s.assignment_id = ? AND r.reviewer_id = cm.id AND r.kind = 'primary') AS assigned,
                       (SELECT COUNT(*) FROM reviews r JOIN submissions s ON s.id = r.submission_id
                        WHERE s.assignment_id = ? AND r.reviewer_id = cm.id AND r.kind = 'primary'
                          AND r.status = 'done') AS done
                FROM course_members cm
                LEFT JOIN assistant_limits l ON l.member_id = cm.id AND l.assignment_id = ?
                WHERE cm.course_id = ? AND cm.is_active = 1 AND cm.role IN ('teacher','senior_assistant','assistant')
                ORDER BY CASE cm.role WHEN 'assistant' THEN 0 WHEN 'senior_assistant' THEN 1 ELSE 2 END, cm.full_name""",
             (aid, aid, aid, a["course_id"]))
    reviewers = [r for r in rows if r["member_id"] in pool_ids or r["assigned"]]
    for r in reviewers:
        r["in_pool"] = r["member_id"] in pool_ids
    subs = q("""SELECT s.id, s.status, s.submitted_at, s.final_score, st.full_name AS student, g.name AS group_name,
                       r.id AS review_id, r.status AS review_status, r.reviewer_id, rv.full_name AS reviewer
                FROM submissions s
                JOIN course_members st ON st.id = s.student_id
                LEFT JOIN course_groups g ON g.id = st.group_id
                LEFT JOIN reviews r ON r.submission_id = s.id AND r.kind = 'primary'
                LEFT JOIN course_members rv ON rv.id = r.reviewer_id
                WHERE s.assignment_id = ? ORDER BY g.name, st.full_name""", (aid,))
    staff = [{"id": r["member_id"], "full_name": r["full_name"], "role": r["role"]} for r in rows]
    return {"reviewers": reviewers, "submissions": subs, "staff": staff,
            "deadline_passed": a["submission_deadline"] <= now_iso()}


@bp.put("/assignments/<int:aid>/limits")
@login_required
def set_limit(aid):
    a = assignment_or_404(aid)
    need_manager(a["course_id"])
    d = body()
    m = q1("SELECT * FROM course_members WHERE id = ? AND course_id = ? AND role IN ('teacher','senior_assistant','assistant')",
           (d.get("member_id"), a["course_id"]))
    if not m:
        bad("Проверяющий не найден")
    value = d.get("max_submissions")
    if value in (None, ""):
        exe("DELETE FROM assistant_limits WHERE assignment_id = ? AND member_id = ?", (aid, m["id"]))
        return {"ok": True}
    try:
        value = int(value)
    except (TypeError, ValueError):
        bad("Лимит — целое число")
    if value < 0:
        bad("Лимит не может быть отрицательным")
    exe("""INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (?, ?, ?)
           ON CONFLICT (assignment_id, member_id) DO UPDATE SET max_submissions = excluded.max_submissions""",
        (aid, m["id"], value))
    return {"ok": True}


@bp.post("/reviews/<int:rid>/reassign")
@login_required
def reassign(rid):
    r = q1("""SELECT r.*, s.assignment_id, a.course_id, a.title FROM reviews r
              JOIN submissions s ON s.id = r.submission_id JOIN assignments a ON a.id = s.assignment_id
              WHERE r.id = ?""", (rid,))
    if not r:
        not_found("Проверка не найдена")
    me = need_manager(r["course_id"])
    if r["status"] == "done":
        bad("Проверка уже завершена — переназначить нельзя")
    target = q1("SELECT * FROM course_members WHERE id = ? AND course_id = ? AND is_active = 1",
                (body().get("member_id"), r["course_id"]))
    if not target or target["role"] not in STAFF:
        bad("Выберите проверяющего из сотрудников курса")
    if r["kind"] == "recheck":
        first = q1("SELECT first_review_id FROM rechecks WHERE second_review_id = ?", (rid,))
        fr = q1("SELECT reviewer_id FROM reviews WHERE id = ?", (first["first_review_id"],)) if first else None
        if fr and fr["reviewer_id"] == target["id"]:
            bad("Перепроверять должен не тот, кто проверял первым")
    exe("DELETE FROM review_item_scores WHERE review_id = ?", (rid,))
    exe("""UPDATE reviews SET reviewer_id = ?, assigned_by = ?, assigned_at = ?, status = 'assigned',
                              started_at = NULL, score = NULL, comment = NULL WHERE id = ?""",
        (target["id"], me["id"], now_iso(), rid))
    if r["kind"] == "recheck":
        notify_member(target["id"], "recheck_assigned", f"Вам назначена перепроверка: «{r['title']}»",
                      f"#/c/{r['course_id']}/r/{rid}")
    return {"ok": True, "by": g.user["id"]}
