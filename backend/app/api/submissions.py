from ..auth import login_required
from ..db import exe, q, q1
from ..errors import bad, forbidden
from ..perm import MANAGERS, STAFF, need_manager, need_member
from ..services.notify import notify_member
from . import body, bp
from .assignments import TYPE_NAMES, criteria_of
from .common import answers_of, files_of_submission, hidden_comments_of, review_full, submission_row


def _seniors(course_id):
    return q("""SELECT cm.full_name, u.telegram, u.vk, cm.email FROM course_members cm
                LEFT JOIN users u ON u.id = cm.user_id
                WHERE cm.course_id = ? AND cm.role = 'senior_assistant' AND cm.is_active = 1""", (course_id,))


@bp.get("/submissions/<int:sid>")
@login_required
def get_submission(sid):
    s = submission_row(sid)
    m = need_member(s["course_id"])
    base = {"id": s["id"], "status": s["status"], "final_score": s["final_score"], "submitted_at": s["submitted_at"],
            "source": s["source"], "student": s["student"], "group_name": s["group_name"],
            "assignment": {"id": s["assignment_id"], "title": s["assignment_title"],
                           "type_name": TYPE_NAMES[s["assignment_type"]], "max_score": s["max_score"],
                           "grading_format": s["grading_format"], "submission_deadline": s["submission_deadline"],
                           "review_deadline": s["review_deadline"]},
            "answers": answers_of(sid), "files": files_of_submission(sid), "course_id": s["course_id"]}

    if m["role"] not in STAFF:
        if s["student_id"] != m["id"]:
            forbidden("Это чужая работа")
        primary = q1("SELECT id FROM reviews WHERE submission_id = ? AND kind = 'primary' AND status = 'done'", (sid,))
        review = review_full(primary["id"]) if primary else None
        if review:
            review = {k: review[k] for k in ("score", "comment", "finished_at", "reviewer", "telegram", "vk", "items")}
        changed = q1("SELECT source, reason, changed_at FROM grade_changes WHERE submission_id = ? ORDER BY id DESC LIMIT 1",
                     (sid,))
        return {**base, "review": review, "grade_change": changed, "seniors": _seniors(s["course_id"])}

    reviews = [review_full(r["id"]) for r in q("SELECT id FROM reviews WHERE submission_id = ? ORDER BY id", (sid,))]
    if m["role"] not in MANAGERS:
        mine = [r for r in reviews if r["reviewer_id"] == m["id"]]
        if not mine:
            forbidden("Эту работу проверяет другой ассистент")
        reviews = mine
    return {**base,
            "student_email": s["student_email"],
            "criteria": criteria_of(s["assignment_id"], include_inactive=True),
            "reviews": reviews,
            "rechecks": q("SELECT * FROM rechecks WHERE submission_id = ? ORDER BY id", (sid,)),
            "grade_changes": q("""SELECT gc.*, cm.full_name AS author, c.title AS criterion FROM grade_changes gc
                                  JOIN course_members cm ON cm.id = gc.author_id
                                  LEFT JOIN criteria c ON c.id = gc.criterion_id
                                  WHERE gc.submission_id = ? ORDER BY gc.id DESC""", (sid,)),
            "hidden_comments": hidden_comments_of(sid),
            "can_grade": m["role"] in MANAGERS}


@bp.post("/submissions/<int:sid>/grade")
@login_required
def correct_grade(sid):
    s = submission_row(sid)
    m = need_manager(s["course_id"])
    d = body()
    try:
        new = round(float(d.get("new_score")), 2)
    except (TypeError, ValueError):
        bad("Новая оценка — число")
    if not 0 <= new <= s["max_score"]:
        bad(f"Оценка — от 0 до {s['max_score']:g}")
    reason = (d.get("reason") or "").strip()
    if not reason:
        bad("Укажите причину изменения")
    cid = d.get("criterion_id") or None
    if cid and not q1("SELECT 1 FROM criteria WHERE id = ? AND assignment_id = ?", (cid, s["assignment_id"])):
        bad("Критерий не относится к заданию")
    exe("""INSERT INTO grade_changes (submission_id, old_score, new_score, reason, criterion_id, source, author_id)
           VALUES (?, ?, ?, ?, ?, 'gradebook', ?)""", (sid, s["final_score"], new, reason, cid, m["id"]))
    exe("UPDATE submissions SET final_score = ? WHERE id = ?", (new, sid))
    notify_member(s["student_id"], "submission_reviewed",
                  f"Оценка за «{s['assignment_title']}» изменена: {new:g} из {s['max_score']:g}",
                  f"#/c/{s['course_id']}/s/{sid}")
    return {"ok": True, "final_score": new}
