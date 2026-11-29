import json
import secrets

from flask import g, request

from ..auth import login_required
from ..db import exe, now_iso, parse_ts, q, q1
from ..errors import bad, not_found
from ..perm import STAFF, need_creator, need_member
from ..services.notify import notify_staff
from ..services.storage import remove_from_disk, save_upload
from . import body, bp
from .courses import course_or_404

TYPES = ("hw", "mini_test", "test")
TYPE_NAMES = {"hw": "ДЗ", "mini_test": "МКР", "test": "КР"}
FORMATS = ("by_criteria", "overall")
QTYPES = ("file", "text", "choice")


def assignment_or_404(aid):
    a = q1("SELECT * FROM assignments WHERE id = ?", (aid,))
    if not a:
        not_found("Задание не найдено")
    return a


def form_of(aid):
    return q1("SELECT * FROM submission_forms WHERE assignment_id = ?", (aid,))


def questions_of(form_id):
    rows = q("SELECT * FROM form_questions WHERE form_id = ? ORDER BY position", (form_id,))
    for r in rows:
        r["options"] = json.loads(r["options"]) if r["options"] else None
    return rows


def criteria_of(aid, include_inactive=False):
    cond = "" if include_inactive else "AND is_active = 1"
    return q(f"SELECT * FROM criteria WHERE assignment_id = ? {cond} ORDER BY is_active DESC, position", (aid,))


def public_criteria(rows):
    """Критерии для студента: без правильных решений."""
    return [{k: v for k, v in c.items() if k != "solution"} for c in rows]


def files_of_assignment(aid):
    return q("SELECT id, name, mime_type, size_bytes FROM files WHERE assignment_id = ? ORDER BY id", (aid,))


def _num(v, what):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        bad(f"{what}: нужно число")


def _clean_criteria(items, max_score, fmt):
    out = []
    for i, c in enumerate(items or [], start=1):
        title = (c.get("title") or "").strip()
        if not title:
            bad(f"У критерия {i} нет названия")
        pts = _num(c.get("max_points"), f"Критерий «{title}»")
        if pts <= 0:
            bad(f"Критерий «{title}»: баллы должны быть больше нуля")
        out.append({"id": c.get("id"), "title": title, "description": (c.get("description") or "").strip() or None,
                    "solution": (c.get("solution") or "").strip() or None, "max_points": pts})
    if fmt == "by_criteria":
        if not out:
            bad("Для оценивания по пунктам нужен хотя бы один критерий")
        total = round(sum(c["max_points"] for c in out), 2)
        if total > max_score + 1e-9:
            bad(f"Сумма баллов по критериям ({total:g}) больше максимальной оценки ({max_score:g})")
    return out


def _clean_questions(items):
    out = []
    for i, x in enumerate(items or [], start=1):
        t = x.get("type")
        if t not in QTYPES:
            bad(f"Поле формы {i}: неизвестный тип")
        text = (x.get("text") or "").strip()
        if not text:
            bad(f"Поле формы {i}: нет текста вопроса")
        opts = None
        if t == "choice":
            opts = [str(o).strip() for o in (x.get("options") or []) if str(o).strip()]
            if len(opts) < 2:
                bad(f"Поле «{text}»: для выбора нужно хотя бы два варианта")
        out.append({"type": t, "text": text, "options": opts, "is_required": bool(x.get("is_required", True))})
    if not out:
        out = [{"type": "file", "text": "Файл с решением", "options": None, "is_required": True}]
    return out


def _clean_main(d, existing=None):
    e = existing or {}
    t = d.get("type", e.get("type"))
    if t not in TYPES:
        bad("Тип задания: ДЗ, МКР или КР")
    title = (d.get("title", e.get("title")) or "").strip()
    if not title:
        bad("Укажите название задания")
    fmt = d.get("grading_format", e.get("grading_format"))
    if fmt not in FORMATS:
        bad("Формат оценивания: по пунктам или общая оценка")
    max_score = _num(d.get("max_score", e.get("max_score", 10)), "Максимальная оценка")
    if not (0 < max_score <= 10):
        bad("Максимальная оценка — больше 0 и не больше 10")
    try:
        sub_dl = parse_ts(d["submission_deadline"]) if "submission_deadline" in d else e.get("submission_deadline")
        rev_dl = parse_ts(d["review_deadline"]) if "review_deadline" in d else e.get("review_deadline")
    except ValueError:
        bad("Некорректная дата")
    if not sub_dl or not rev_dl:
        bad("Укажите оба дедлайна: сдачи и проверки")
    if rev_dl <= sub_dl:
        bad("Дедлайн проверки должен быть позже дедлайна сдачи")
    desc = (d.get("description", e.get("description")) or "").strip() or None
    return {"type": t, "title": title, "description": desc, "grading_format": fmt, "max_score": max_score,
            "submission_deadline": sub_dl, "review_deadline": rev_dl}


def _snapshot(aid):
    return [{"title": c["title"], "max_points": c["max_points"], "description": c["description"],
             "solution": c["solution"]} for c in criteria_of(aid)]


def _write_criteria(aid, items):
    """Сохраняет критерии. Удалённые, по которым уже ставили баллы, деактивируются, а не удаляются."""
    existing = {c["id"]: c for c in criteria_of(aid, include_inactive=True)}
    for cid in existing:  # освобождаем позиции, чтобы не упереться в UNIQUE (assignment_id, position)
        exe("UPDATE criteria SET position = ? WHERE id = ?", (-cid, cid))
    keep = set()
    for pos, c in enumerate(items, start=1):
        cid = c.get("id")
        if cid in existing:
            exe("UPDATE criteria SET position = ?, title = ?, description = ?, solution = ?, max_points = ?, "
                "is_active = 1 WHERE id = ?", (pos, c["title"], c["description"], c["solution"], c["max_points"], cid))
            keep.add(cid)
        else:
            exe("INSERT INTO criteria (assignment_id, position, title, description, solution, max_points) "
                "VALUES (?, ?, ?, ?, ?, ?)", (aid, pos, c["title"], c["description"], c["solution"], c["max_points"]))
    tail = len(items)
    for cid in existing:
        if cid in keep:
            continue
        used = q1("SELECT 1 FROM review_item_scores WHERE criterion_id = ? LIMIT 1", (cid,)) or \
            q1("SELECT 1 FROM grade_changes WHERE criterion_id = ? LIMIT 1", (cid,))
        if used:
            tail += 1
            exe("UPDATE criteria SET is_active = 0, position = ? WHERE id = ?", (1000 + tail, cid))
        else:
            exe("DELETE FROM criteria WHERE id = ?", (cid,))


def _write_questions(form_id, items):
    exe("DELETE FROM form_questions WHERE form_id = ?", (form_id,))
    for pos, x in enumerate(items, start=1):
        exe("INSERT INTO form_questions (form_id, position, type, text, options, is_required) VALUES (?, ?, ?, ?, ?, ?)",
            (form_id, pos, x["type"], x["text"], json.dumps(x["options"], ensure_ascii=False) if x["options"] else None,
             int(x["is_required"])))


def _describe_change(before, after):
    b = {c["title"]: c for c in before}
    a = {c["title"]: c for c in after}
    parts = []
    added = [t for t in a if t not in b]
    removed = [t for t in b if t not in a]
    changed = [t for t in a if t in b and any(a[t].get(k) != b[t].get(k)
                                              for k in ("max_points", "description", "solution"))]
    if added:
        parts.append("добавлены: " + ", ".join(f"«{t}»" for t in added))
    if removed:
        parts.append("убраны: " + ", ".join(f"«{t}»" for t in removed))
    if changed:
        parts.append("изменены: " + ", ".join(f"«{t}»" for t in changed))
    if not parts:
        parts.append("изменён порядок критериев")
    return "; ".join(parts)


def has_submissions(aid):
    return bool(q1("SELECT 1 FROM submissions WHERE assignment_id = ? LIMIT 1", (aid,)))


def assignment_payload(a, staff):
    form = form_of(a["id"])
    out = dict(a)
    out["type_name"] = TYPE_NAMES[a["type"]]
    out["criteria"] = criteria_of(a["id"]) if staff else public_criteria(criteria_of(a["id"]))
    out["questions"] = questions_of(form["id"]) if form else []
    out["files"] = files_of_assignment(a["id"])
    out["form"] = {"token": form["token"], "is_open": bool(form["is_open"])} if form else None
    if staff:
        out["has_submissions"] = has_submissions(a["id"])
        out["changes"] = q("""SELECT ch.id, ch.description, ch.changed_at, cm.full_name AS author
                              FROM criteria_changes ch JOIN course_members cm ON cm.id = ch.author_id
                              WHERE ch.assignment_id = ? ORDER BY ch.id DESC""", (a["id"],))
    return out


@bp.get("/courses/<int:course_id>/assignments")
@login_required
def list_assignments(course_id):
    course_or_404(course_id)
    m = need_member(course_id)
    if m["role"] in STAFF:
        items = q("""SELECT a.*,
                       (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id) AS submitted,
                       (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.status = 'reviewed') AS reviewed,
                       (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.status = 'submitted') AS undistributed,
                       (SELECT COUNT(*) FROM course_members cm WHERE cm.course_id = a.course_id AND cm.role = 'student'
                          AND cm.is_active = 1) AS students
                     FROM assignments a WHERE a.course_id = ? ORDER BY a.submission_deadline, a.id""", (course_id,))
    else:
        items = q("""SELECT a.id, a.type, a.title, a.submission_deadline, a.review_deadline, a.grading_format,
                            a.max_score, a.status, s.id AS submission_id, s.status AS submission_status,
                            s.final_score, s.submitted_at
                     FROM assignments a
                     LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = ?
                     WHERE a.course_id = ? AND a.status <> 'draft' ORDER BY a.submission_deadline, a.id""",
                  (m["id"], course_id))
    for it in items:
        it["type_name"] = TYPE_NAMES[it["type"]]
    return {"items": items}


@bp.post("/courses/<int:course_id>/assignments")
@login_required
def create_assignment(course_id):
    course_or_404(course_id)
    m = need_creator(course_id)
    d = body()
    main = _clean_main(d)
    crit = _clean_criteria(d.get("criteria"), main["max_score"], main["grading_format"])
    questions = _clean_questions(d.get("questions"))
    status = "published" if d.get("publish") else "draft"
    aid = exe("""INSERT INTO assignments (course_id, type, title, description, submission_deadline, review_deadline,
                                          grading_format, max_score, status, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
              (course_id, main["type"], main["title"], main["description"], main["submission_deadline"],
               main["review_deadline"], main["grading_format"], main["max_score"], status, m["id"]))
    _write_criteria(aid, crit)
    fid = exe("INSERT INTO submission_forms (assignment_id, token, is_open) VALUES (?, ?, 1)",
              (aid, secrets.token_urlsafe(9)))
    _write_questions(fid, questions)
    return {"id": aid}


@bp.get("/assignments/<int:aid>")
@login_required
def get_assignment(aid):
    a = assignment_or_404(aid)
    m = need_member(a["course_id"])
    staff = m["role"] in STAFF
    if not staff and a["status"] == "draft":
        not_found("Задание не найдено")
    return assignment_payload(a, staff)


@bp.put("/assignments/<int:aid>")
@login_required
def update_assignment(aid):
    a = assignment_or_404(aid)
    m = need_creator(a["course_id"])
    d = body()
    main = _clean_main(d, a)
    before = _snapshot(aid)
    exe("""UPDATE assignments SET type = ?, title = ?, description = ?, submission_deadline = ?, review_deadline = ?,
                                  grading_format = ?, max_score = ? WHERE id = ?""",
        (main["type"], main["title"], main["description"], main["submission_deadline"], main["review_deadline"],
         main["grading_format"], main["max_score"], aid))
    if "criteria" in d:
        crit = _clean_criteria(d.get("criteria"), main["max_score"], main["grading_format"])
        _write_criteria(aid, crit)
    elif main["grading_format"] == "by_criteria":
        _clean_criteria(criteria_of(aid), main["max_score"], "by_criteria")
    if "questions" in d:
        form = form_of(aid)
        new_q = _clean_questions(d.get("questions"))
        old_q = [{"type": x["type"], "text": x["text"], "options": x["options"], "is_required": bool(x["is_required"])}
                 for x in questions_of(form["id"])]
        if new_q != old_q:
            if has_submissions(aid):
                bad("Поля формы нельзя менять после первых сдач")
            _write_questions(form["id"], new_q)
    after = _snapshot(aid)
    if a["status"] != "draft" and before != after:
        desc = _describe_change(before, after)
        exe("INSERT INTO criteria_changes (assignment_id, author_id, description, before, after) VALUES (?, ?, ?, ?, ?)",
            (aid, m["id"], desc, json.dumps(before, ensure_ascii=False), json.dumps(after, ensure_ascii=False)))
        notify_staff(a["course_id"], "criteria_updated",
                     f"Обновлены критерии «{main['title']}»: {desc}", f"#/c/{a['course_id']}/a/{aid}",
                     exclude_member_id=m["id"])
    return assignment_payload(q1("SELECT * FROM assignments WHERE id = ?", (aid,)), True)


@bp.post("/assignments/<int:aid>/publish")
@login_required
def publish_assignment(aid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    if a["grading_format"] == "by_criteria" and not criteria_of(aid):
        bad("Добавьте критерии перед публикацией")
    exe("UPDATE assignments SET status = 'published' WHERE id = ?", (aid,))
    exe("UPDATE submission_forms SET is_open = 1 WHERE assignment_id = ?", (aid,))
    return {"ok": True}


@bp.post("/assignments/<int:aid>/close")
@login_required
def close_assignment(aid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    if a["status"] == "draft":
        bad("Черновик нельзя закрыть — его можно удалить")
    exe("UPDATE assignments SET status = 'closed' WHERE id = ?", (aid,))
    exe("UPDATE submission_forms SET is_open = 0 WHERE assignment_id = ?", (aid,))
    return {"ok": True}


@bp.post("/assignments/<int:aid>/reopen")
@login_required
def reopen_assignment(aid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    exe("UPDATE assignments SET status = 'published' WHERE id = ?", (aid,))
    exe("UPDATE submission_forms SET is_open = 1 WHERE assignment_id = ?", (aid,))
    return {"ok": True}


@bp.delete("/assignments/<int:aid>")
@login_required
def delete_assignment(aid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    if a["status"] != "draft" or has_submissions(aid):
        bad("Удалить можно только черновик без сдач")
    for f in q("SELECT storage_path FROM files WHERE assignment_id = ?", (aid,)):
        remove_from_disk(f["storage_path"])
    exe("DELETE FROM assignments WHERE id = ?", (aid,))
    return {"ok": True}


@bp.post("/assignments/<int:aid>/files")
@login_required
def upload_assignment_files(aid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    files = request.files.getlist("files")
    if not files:
        bad("Выберите файлы")
    ids = [save_upload(f, assignment_id=aid) for f in files if f and f.filename]
    return {"ids": ids, "files": files_of_assignment(aid)}


@bp.delete("/assignments/<int:aid>/files/<int:fid>")
@login_required
def delete_assignment_file(aid, fid):
    a = assignment_or_404(aid)
    need_creator(a["course_id"])
    f = q1("SELECT * FROM files WHERE id = ? AND assignment_id = ?", (fid, aid))
    if not f:
        not_found("Файл не найден")
    exe("DELETE FROM files WHERE id = ?", (fid,))
    remove_from_disk(f["storage_path"])
    return {"files": files_of_assignment(aid)}


def now_passed(ts):
    return ts <= now_iso()


__all__ = ["assignment_or_404", "criteria_of", "public_criteria", "questions_of", "form_of", "TYPE_NAMES", "g"]
