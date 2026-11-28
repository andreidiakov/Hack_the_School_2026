from flask import g, request

from ..auth import login_required
from ..db import exe, now_iso, q, q1
from ..errors import bad, forbidden, not_found
from ..perm import MANAGERS, need_staff
from ..services.notify import notify_member
from . import body, bp
from .assignments import TYPE_NAMES, criteria_of
from .common import answers_of, files_of_submission, hidden_comments_of, review_items, submission_row
from .courses import course_or_404

TODO = ("assigned", "in_progress")


def _my_reviews(course_id, member_id):
    return q("""SELECT r.id, r.kind, r.status, r.score, r.assigned_at, r.finished_at,
                       a.id AS assignment_id, a.title AS assignment_title, a.type AS assignment_type,
                       a.review_deadline, a.max_score, s.id AS submission_id, s.submitted_at,
                       st.full_name AS student, g.name AS group_name
                FROM reviews r
                JOIN submissions s ON s.id = r.submission_id
                JOIN assignments a ON a.id = s.assignment_id
                JOIN course_members st ON st.id = s.student_id
                LEFT JOIN course_groups g ON g.id = st.group_id
                WHERE a.course_id = ? AND r.reviewer_id = ?""", (course_id, member_id))


@bp.get("/courses/<int:course_id>/my-reviews")
@login_required
def my_reviews(course_id):
    course_or_404(course_id)
    m = need_staff(course_id)
    items = _my_reviews(course_id, m["id"])
    aid = request.args.get("assignment_id", type=int)
    status = request.args.get("status") or ""
    text = (request.args.get("q") or "").strip().lower()
    sort = request.args.get("sort") or "deadline"
    if aid:
        items = [i for i in items if i["assignment_id"] == aid]
    if status == "todo":
        items = [i for i in items if i["status"] in TODO]
    elif status == "done":
        items = [i for i in items if i["status"] == "done"]
    elif status == "recheck":
        items = [i for i in items if i["kind"] == "recheck"]
    if text:  # фильтр в Python: lower() в SQLite не знает кириллицу
        items = [i for i in items if text in i["student"].lower()]
    keys = {
        "deadline": lambda i: (i["status"] == "done", i["review_deadline"], i["submitted_at"]),
        "submitted": lambda i: i["submitted_at"],
        "name": lambda i: i["student"].lower(),
    }
    items.sort(key=keys.get(sort, keys["deadline"]))
    for i in items:
        i["type_name"] = TYPE_NAMES[i["assignment_type"]]
    # прогресс по заданиям
    all_items = _my_reviews(course_id, m["id"])
    progress = {}
    for i in all_items:
        p = progress.setdefault(i["assignment_id"], {"assignment_id": i["assignment_id"],
                                                     "title": i["assignment_title"],
                                                     "review_deadline": i["review_deadline"],
                                                     "total": 0, "done": 0, "limit": None})
        p["total"] += 1
        p["done"] += i["status"] == "done"
    for p in progress.values():
        lim = q1("SELECT max_submissions FROM assistant_limits WHERE assignment_id = ? AND member_id = ?",
                 (p["assignment_id"], m["id"]))
        p["limit"] = lim["max_submissions"] if lim else None
        p["left"] = p["total"] - p["done"]
    return {"items": items, "progress": sorted(progress.values(), key=lambda p: p["review_deadline"]),
            "left": sum(1 for i in all_items if i["status"] in TODO)}


@bp.get("/courses/<int:course_id>/my-reviews/next")
@login_required
def next_review(course_id):
    course_or_404(course_id)
    m = need_staff(course_id)
    todo = [i for i in _my_reviews(course_id, m["id"]) if i["status"] in TODO]
    todo.sort(key=lambda i: (i["status"] != "in_progress", i["review_deadline"], i["submitted_at"]))
    return {"review_id": todo[0]["id"] if todo else None}


def _review_or_404(rid):
    r = q1("SELECT * FROM reviews WHERE id = ?", (rid,))
    if not r:
        not_found("Проверка не найдена")
    return r


@bp.get("/reviews/<int:rid>")
@login_required
def get_review(rid):
    r = _review_or_404(rid)
    s = submission_row(r["submission_id"])
    m = need_staff(s["course_id"])
    is_reviewer = r["reviewer_id"] == m["id"]
    if not is_reviewer and m["role"] not in MANAGERS:
        forbidden("Это проверка другого ассистента")
    if is_reviewer and r["status"] == "assigned":
        exe("UPDATE reviews SET status = 'in_progress', started_at = ? WHERE id = ?", (now_iso(), rid))
        if r["kind"] == "primary" and s["status"] in ("submitted", "awaiting_review"):
            exe("UPDATE submissions SET status = 'in_review' WHERE id = ?", (s["id"],))
        r = _review_or_404(rid)
    a = q1("SELECT * FROM assignments WHERE id = ?", (s["assignment_id"],))
    changes = q("""SELECT ch.description, ch.changed_at, cm.full_name AS author FROM criteria_changes ch
                   JOIN course_members cm ON cm.id = ch.author_id
                   WHERE ch.assignment_id = ? ORDER BY ch.id DESC LIMIT 5""", (a["id"],))
    files = q("SELECT id, name, mime_type, size_bytes FROM files WHERE assignment_id = ?", (a["id"],))
    return {
        "review": r,
        "items": review_items(rid),
        "editable": is_reviewer and r["status"] != "done",
        "assignment": {**a, "type_name": TYPE_NAMES[a["type"]], "criteria": criteria_of(a["id"]),
                       "files": files, "changes": changes},
        "submission": {"id": s["id"], "status": s["status"], "submitted_at": s["submitted_at"],
                       "student": s["student"], "group_name": s["group_name"],
                       "answers": answers_of(s["id"]), "files": files_of_submission(s["id"])},
        "hidden_comments": hidden_comments_of(s["id"]),
    }


@bp.put("/reviews/<int:rid>")
@login_required
def save_review(rid):
    r = _review_or_404(rid)
    s = submission_row(r["submission_id"])
    m = need_staff(s["course_id"])
    if r["reviewer_id"] != m["id"]:
        forbidden("Сохранять может только назначенный проверяющий")
    if r["status"] == "done":
        bad("Проверка уже завершена. Исправить оценку можно через ведомость.")
    a = q1("SELECT * FROM assignments WHERE id = ?", (s["assignment_id"],))
    d = body()
    finish = bool(d.get("finish"))
    comment = (d.get("comment") or "").strip() or None
    crit = {c["id"]: c for c in criteria_of(a["id"])}
    items = []
    total = None
    if a["grading_format"] == "by_criteria":
        seen = set()
        for it in d.get("items") or []:
            cid = it.get("criterion_id")
            if cid not in crit:
                bad("Критерий не относится к заданию")
            if cid in seen:
                bad("Критерий указан дважды")
            seen.add(cid)
            pts = it.get("points")
            if pts in (None, ""):
                continue
            try:
                pts = round(float(pts), 2)
            except (TypeError, ValueError):
                bad(f"«{crit[cid]['title']}»: баллы — число")
            if not 0 <= pts <= crit[cid]["max_points"]:
                bad(f"«{crit[cid]['title']}»: от 0 до {crit[cid]['max_points']:g}")
            items.append((cid, pts, (it.get("comment") or "").strip() or None))
        if items:
            total = round(sum(p for _, p, _ in items), 2)
            if total > a["max_score"] + 1e-9:
                bad(f"Сумма {total:g} больше максимальной оценки {a['max_score']:g}")
        if finish and len(items) < len(crit):
            missing = [c["title"] for cid, c in crit.items() if cid not in {i[0] for i in items}]
            bad("Поставьте баллы по всем пунктам: " + ", ".join(f"«{t}»" for t in missing))
    else:
        sc = d.get("score")
        if sc not in (None, ""):
            try:
                total = round(float(sc), 2)
            except (TypeError, ValueError):
                bad("Оценка — число")
            if not 0 <= total <= a["max_score"]:
                bad(f"Оценка — от 0 до {a['max_score']:g}")
        if finish and total is None:
            bad("Поставьте оценку")
    exe("DELETE FROM review_item_scores WHERE review_id = ?", (rid,))
    for cid, pts, cm in items:
        exe("INSERT INTO review_item_scores (review_id, criterion_id, points, comment) VALUES (?, ?, ?, ?)",
            (rid, cid, pts, cm))
    now = now_iso()
    started = r["started_at"] or now
    if finish:
        exe("UPDATE reviews SET score = ?, comment = ?, status = 'done', started_at = ?, finished_at = ? WHERE id = ?",
            (total, comment, started, now, rid))
        if r["kind"] == "primary":
            approved = q1("SELECT 1 FROM rechecks WHERE submission_id = ? AND approved_at IS NOT NULL", (s["id"],))
            pending = q1("SELECT 1 FROM rechecks WHERE submission_id = ? AND approved_at IS NULL", (s["id"],))
            if not approved:
                exe("UPDATE submissions SET final_score = ? WHERE id = ?", (total, s["id"]))
            exe("UPDATE submissions SET status = ? WHERE id = ?", ("rechecking" if pending else "reviewed", s["id"]))
            notify_member(s["student_id"], "submission_reviewed",
                          f"Проверено: «{a['title']}» — {total:g} из {a['max_score']:g}",
                          f"#/c/{a['course_id']}/s/{s['id']}")
        else:
            rc = q1("SELECT initiated_by FROM rechecks WHERE second_review_id = ?", (rid,))
            if rc:
                notify_member(rc["initiated_by"], "recheck_assigned",
                              f"Перепроверка готова к сравнению: «{a['title']}», {s['student']}",
                              f"#/c/{a['course_id']}/rechecks")
    else:
        exe("UPDATE reviews SET score = ?, comment = ?, status = 'in_progress', started_at = ? WHERE id = ?",
            (total, comment, started, rid))
    return {"ok": True, "score": total, "finished": finish, "by": g.user["id"]}


@bp.post("/submissions/<int:sid>/hidden-comments")
@login_required
def add_hidden_comment(sid):
    s = submission_row(sid)
    m = need_staff(s["course_id"])
    text = (body().get("text") or "").strip()
    if not text:
        bad("Пустой комментарий")
    exe("INSERT INTO hidden_comments (submission_id, author_id, text) VALUES (?, ?, ?)", (sid, m["id"], text[:2000]))
    return {"items": hidden_comments_of(sid)}
