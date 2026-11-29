"""Публичная форма сдачи: доступна по ссылке без входа, студент выбирает себя из списка группы."""
from flask import request

from ..db import exe, now_iso, q, q1
from ..errors import ApiError, bad, not_found
from ..services.distribution import distribute_assignment
from ..services.storage import remove_from_disk, save_upload
from . import bp
from .assignments import TYPE_NAMES, files_of_assignment, questions_of
from .files import send_stored


def open_form(token):
    form = q1("SELECT * FROM submission_forms WHERE token = ?", (token,))
    if not form:
        not_found("Форма не найдена")
    a = q1("SELECT * FROM assignments WHERE id = ?", (form["assignment_id"],))
    if a["status"] == "draft":
        not_found("Форма не найдена")
    return form, a


@bp.get("/public/forms/<token>")
def public_form(token):
    form, a = open_form(token)
    course = q1("SELECT id, title, academic_year, module FROM courses WHERE id = ?", (a["course_id"],))
    groups = q("SELECT id, name FROM course_groups WHERE course_id = ? ORDER BY name", (a["course_id"],))
    students = q("""SELECT id, full_name, group_id FROM course_members
                    WHERE course_id = ? AND role = 'student' AND is_active = 1 ORDER BY full_name""", (a["course_id"],))
    for g in groups:
        g["students"] = [{"id": s["id"], "full_name": s["full_name"]} for s in students if s["group_id"] == g["id"]]
    return {
        "course": course,
        "assignment": {"id": a["id"], "title": a["title"], "type": a["type"], "type_name": TYPE_NAMES[a["type"]],
                       "description": a["description"], "submission_deadline": a["submission_deadline"],
                       "status": a["status"]},
        "is_open": bool(form["is_open"]) and a["status"] == "published",
        "files": files_of_assignment(a["id"]),
        "questions": questions_of(form["id"]),
        "groups": [g for g in groups if g["students"]],
    }


@bp.get("/public/forms/<token>/files/<int:fid>")
def public_form_file(token, fid):
    _, a = open_form(token)
    f = q1("SELECT * FROM files WHERE id = ? AND assignment_id = ?", (fid, a["id"]))
    if not f:
        not_found("Файл не найден")
    return send_stored(f)


@bp.post("/public/forms/<token>/submit")
def public_submit(token):
    form, a = open_form(token)
    if not form["is_open"] or a["status"] != "published":
        raise ApiError(409, "Приём работ по этому заданию закрыт")
    try:
        member_id = int(request.form.get("member_id") or 0)
    except ValueError:
        member_id = 0
    st = q1("SELECT * FROM course_members WHERE id = ? AND course_id = ? AND role = 'student' AND is_active = 1",
            (member_id, a["course_id"]))
    if not st:
        bad("Выберите себя из списка группы")
    questions = questions_of(form["id"])
    answers, uploads = {}, {}
    for qn in questions:
        key = str(qn["id"])
        if qn["type"] == "file":
            files = [f for f in request.files.getlist(f"f_{key}") if f and f.filename]
            if qn["is_required"] and not files:
                bad(f"Прикрепите файл: «{qn['text']}»")
            uploads[qn["id"]] = files
        else:
            v = (request.form.get(f"q_{key}") or "").strip()
            if qn["type"] == "choice" and v and v not in (qn["options"] or []):
                bad(f"Выберите вариант из списка: «{qn['text']}»")
            if qn["is_required"] and not v:
                bad(f"Заполните поле: «{qn['text']}»")
            answers[qn["id"]] = v
    existing = q1("SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ?", (a["id"], st["id"]))
    now = now_iso()
    if existing:
        busy = q1("SELECT 1 FROM reviews WHERE submission_id = ? AND status <> 'assigned'", (existing["id"],))
        if busy or existing["status"] in ("reviewed", "rechecking"):
            raise ApiError(409, "Работу уже проверяют — пересдать её нельзя. Напишите старшему ассистенту.")
        sid = existing["id"]
        for f in q("SELECT storage_path FROM files WHERE submission_id = ?", (sid,)):
            remove_from_disk(f["storage_path"])
        exe("DELETE FROM files WHERE submission_id = ?", (sid,))
        exe("DELETE FROM form_answers WHERE submission_id = ?", (sid,))
        exe("UPDATE submissions SET submitted_at = ? WHERE id = ?", (now, sid))
    else:
        sid = exe("INSERT INTO submissions (assignment_id, student_id, source, status, submitted_at) "
                  "VALUES (?, ?, 'form', 'submitted', ?)", (a["id"], st["id"], now))
    for qn in questions:
        if qn["type"] == "file":
            for f in uploads.get(qn["id"], []):
                save_upload(f, submission_id=sid, question_id=qn["id"])
        else:
            v = answers.get(qn["id"]) or None
            exe("INSERT INTO form_answers (submission_id, question_id, text_value, choice_value) VALUES (?, ?, ?, ?)",
                (sid, qn["id"], v if qn["type"] == "text" else None, v if qn["type"] == "choice" else None))
    late = now > a["submission_deadline"]
    # каждая новая работа сразу получает проверяющего; пересданная остаётся у прежнего
    distribute_assignment(a["id"])
    return {"submission_id": sid, "submitted_at": now, "late": late, "resubmitted": bool(existing),
            "student": st["full_name"], "assignment": a["title"]}
