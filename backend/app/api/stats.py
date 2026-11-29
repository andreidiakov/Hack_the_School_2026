import statistics

from flask import request

from ..auth import login_required
from ..db import now_iso, q
from ..perm import need_manager
from . import bp
from .assignments import TYPE_NAMES
from .common import minutes_between
from .courses import course_or_404

FLAG_DEVIATION = 1.0   # балла — заметное отклонение от среднего по заданию
FLAG_MIN_REVIEWS = 3


@bp.get("/courses/<int:course_id>/stats")
@login_required
def stats(course_id):
    course_or_404(course_id)
    need_manager(course_id)
    aid = request.args.get("assignment_id", type=int)
    gid = request.args.get("group_id", type=int)
    cond, args = "", [course_id]
    if aid:
        cond += " AND a.id = ?"
        args.append(aid)
    if gid:
        cond += " AND st.group_id = ?"
        args.append(gid)
    rows = q(f"""SELECT r.id, r.reviewer_id, r.status, r.score, r.started_at, r.finished_at,
                        a.id AS assignment_id, a.max_score, s.id AS submission_id,
                        st.full_name AS student, a.title AS assignment_title
                 FROM reviews r
                 JOIN submissions s ON s.id = r.submission_id
                 JOIN assignments a ON a.id = s.assignment_id
                 JOIN course_members st ON st.id = s.student_id
                 WHERE a.course_id = ? AND r.kind = 'primary' {cond}""", tuple(args))
    done = [r for r in rows if r["status"] == "done" and r["score"] is not None]
    by_assignment = {}
    for r in done:
        by_assignment.setdefault(r["assignment_id"], []).append(r["score"])
    mean = {k: statistics.fmean(v) for k, v in by_assignment.items()}

    staff = q("""SELECT id, full_name, role FROM course_members WHERE course_id = ? AND is_active = 1
                 AND role IN ('teacher','senior_assistant','assistant')""", (course_id,))
    out = []
    for m in staff:
        mine = [r for r in rows if r["reviewer_id"] == m["id"]]
        if not mine and m["role"] != "assistant":
            continue
        md = [r for r in mine if r in done]
        mins = [x for x in (minutes_between(r["started_at"], r["finished_at"]) for r in md) if x is not None]
        dev = statistics.fmean([r["score"] - mean[r["assignment_id"]] for r in md]) if md else None
        out.append({
            "member_id": m["id"], "full_name": m["full_name"], "role": m["role"],
            "works": [{k: r[k] for k in ("submission_id", "student", "assignment_title", "score", "status")}
                      for r in sorted(mine, key=lambda r: (r["student"], r["assignment_id"]))],
            "assigned": len(mine), "done": len(md), "pending": len(mine) - len(md),
            "avg_score": round(statistics.fmean([r["score"] for r in md]), 2) if md else None,
            "deviation": round(dev, 2) if dev is not None else None,
            "avg_minutes": round(statistics.fmean(mins), 1) if mins else None,
            "median_minutes": round(statistics.median(mins), 1) if mins else None,
            "flag": bool(md) and len(md) >= FLAG_MIN_REVIEWS and abs(dev) >= FLAG_DEVIATION,
        })
    out.sort(key=lambda x: (-(abs(x["deviation"]) if x["deviation"] is not None else -1), x["full_name"]))
    overall = round(statistics.fmean([r["score"] for r in done]), 2) if done else None
    return {"reviewers": out, "overall_avg": overall, "reviewed": len(done),
            "flag_threshold": FLAG_DEVIATION, "flag_min_reviews": FLAG_MIN_REVIEWS}


@bp.get("/courses/<int:course_id>/progress")
@login_required
def progress(course_id):
    course_or_404(course_id)
    need_manager(course_id)
    aid = request.args.get("assignment_id", type=int)
    gid = request.args.get("group_id", type=int)
    now = now_iso()
    assignments = q("""SELECT id, type, title, submission_deadline, review_deadline FROM assignments
                       WHERE course_id = ? AND status <> 'draft' AND (? IS NULL OR id = ?) ORDER BY submission_deadline""", (course_id, aid, aid))
    out = []
    for a in assignments:
        rows = q("""SELECT cm.id AS member_id, cm.full_name, COUNT(r.id) AS assigned,
                           SUM(r.status = 'done') AS done
                    FROM reviews r JOIN submissions s ON s.id = r.submission_id
                    JOIN course_members cm ON cm.id = r.reviewer_id
                    JOIN course_members st ON st.id = s.student_id
                    WHERE s.assignment_id = ? AND r.kind = 'primary' AND (? IS NULL OR st.group_id = ?)
                    GROUP BY cm.id ORDER BY cm.full_name""", (a["id"], gid, gid))
        overdue = a["review_deadline"] <= now
        for r in rows:
            r["done"] = r["done"] or 0
            r["overdue"] = (r["assigned"] - r["done"]) if overdue else 0
        undistributed = q("SELECT COUNT(*) n FROM submissions s JOIN course_members st ON st.id = s.student_id WHERE s.assignment_id = ? AND s.status = 'submitted' AND (? IS NULL OR st.group_id = ?)",
                          (a["id"], gid, gid))[0]["n"]
        out.append({**a, "type_name": TYPE_NAMES[a["type"]], "reviewers": rows, "undistributed": undistributed,
                    "review_overdue": overdue})
    return {"items": out}
