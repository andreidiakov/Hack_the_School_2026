from flask import g

from ..auth import login_required
from ..db import now_iso, q
from . import bp
from .assignments import TYPE_NAMES


@bp.get("/student/courses")
@login_required
def student_courses():
    now = now_iso()
    out = []
    for m in q("""SELECT cm.id, cm.course_id, c.title, c.academic_year, c.module, g.name AS group_name
                  FROM course_members cm JOIN courses c ON c.id = cm.course_id
                  LEFT JOIN course_groups g ON g.id = cm.group_id
                  WHERE cm.user_id = ? AND cm.role = 'student' AND cm.is_active = 1""", (g.user["id"],)):
        tasks = q("""SELECT a.id, a.type, a.title, a.submission_deadline, a.max_score, a.status, f.token,
                            s.id AS submission_id, s.status AS submission_status, s.final_score, s.submitted_at
                     FROM assignments a
                     LEFT JOIN submission_forms f ON f.assignment_id = a.id
                     LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = ?
                     WHERE a.course_id = ? AND a.status <> 'draft'
                     ORDER BY a.submission_deadline""", (m["id"], m["course_id"]))
        for t in tasks:
            t["type_name"] = TYPE_NAMES[t["type"]]
            t["overdue"] = t["submission_deadline"] <= now
        out.append({**m, "assignments": tasks})
    upcoming = sorted([{**t, "course_title": c["title"], "course_id": c["course_id"]}
                       for c in out for t in c["assignments"]
                       if not t["submission_id"] and not t["overdue"] and t["status"] == "published"],
                      key=lambda t: t["submission_deadline"])[:5]
    return {"courses": out, "upcoming": upcoming}
