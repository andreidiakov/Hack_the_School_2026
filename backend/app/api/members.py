import csv
import io

from ..auth import is_hse_email, login_required, norm_email
from ..db import exe, q, q1
from ..errors import bad, conflict, not_found
from ..perm import need_staff, need_teacher
from . import body, bp
from .courses import course_or_404

ROLES = ("teacher", "senior_assistant", "assistant", "student")


def group_id_for(course_id, name, create=True):
    name = (name or "").strip()
    if not name:
        return None
    g = q1("SELECT id FROM course_groups WHERE course_id = ? AND name = ?", (course_id, name))
    if g:
        return g["id"]
    if not create:
        return None
    return exe("INSERT INTO course_groups (course_id, name) VALUES (?, ?)", (course_id, name))


def add_member(course_id, email, full_name, role, group_name=None):
    email = norm_email(email)
    full_name = (full_name or "").strip()
    if not is_hse_email(email):
        bad(f"Нужна почта ВШЭ: {email or 'пусто'}")
    if not full_name:
        bad(f"Не указано ФИО для {email}")
    if role not in ROLES:
        bad("Неизвестная роль")
    if q1("SELECT id FROM course_members WHERE course_id = ? AND email = ?", (course_id, email)):
        conflict(f"{email} уже есть в курсе — в одном курсе у человека одна роль")
    gid = group_id_for(course_id, group_name) if role == "student" else None
    if role == "student" and not gid:
        bad(f"Для студента {email} нужна группа")
    user = q1("SELECT id FROM users WHERE email = ?", (email,))
    return exe("INSERT INTO course_members (course_id, group_id, user_id, email, full_name, role) "
               "VALUES (?, ?, ?, ?, ?, ?)", (course_id, gid, user["id"] if user else None, email, full_name, role))


@bp.get("/courses/<int:course_id>/members")
@login_required
def list_members(course_id):
    course_or_404(course_id)
    need_staff(course_id)
    items = q("""SELECT cm.id, cm.email, cm.full_name, cm.role, cm.group_id, g.name AS group_name,
                        cm.can_create_assignments, cm.can_recheck, cm.is_active,
                        cm.user_id IS NOT NULL AS registered, u.telegram, u.vk
                 FROM course_members cm
                 LEFT JOIN course_groups g ON g.id = cm.group_id
                 LEFT JOIN users u ON u.id = cm.user_id
                 WHERE cm.course_id = ?
                 ORDER BY CASE cm.role WHEN 'teacher' THEN 0 WHEN 'senior_assistant' THEN 1
                          WHEN 'assistant' THEN 2 ELSE 3 END, g.name, cm.full_name""", (course_id,))
    return {"items": items}


@bp.post("/courses/<int:course_id>/members")
@login_required
def create_member(course_id):
    course_or_404(course_id)
    need_teacher(course_id)
    d = body()
    mid = add_member(course_id, d.get("email"), d.get("full_name"), d.get("role"), d.get("group_name"))
    return {"id": mid}


@bp.post("/courses/<int:course_id>/members/import")
@login_required
def import_members(course_id):
    """Импорт студентов: строки «ФИО;почта;группа» (разделитель ; , или табуляция)."""
    course_or_404(course_id)
    need_teacher(course_id)
    text = (body().get("text") or "").strip()
    if not text:
        bad("Вставьте список студентов")
    sample = text.splitlines()[0]
    delim = ";" if ";" in sample else ("\t" if "\t" in sample else ",")
    created, skipped, problems = 0, 0, []
    for i, row in enumerate(csv.reader(io.StringIO(text), delimiter=delim), start=1):
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        if len(cells) < 3:
            problems.append(f"Строка {i}: нужно три поля — ФИО, почта, группа")
            continue
        name, email, group = cells[0], norm_email(cells[1]), cells[2]
        if i == 1 and "@" not in email:
            continue  # заголовок
        if q1("SELECT id FROM course_members WHERE course_id = ? AND email = ?", (course_id, email)):
            skipped += 1
            continue
        if not is_hse_email(email):
            problems.append(f"Строка {i}: {email or 'пустая почта'} — не почта ВШЭ")
            continue
        if not name or not group:
            problems.append(f"Строка {i}: не хватает ФИО или группы")
            continue
        add_member(course_id, email, name, "student", group)
        created += 1
    return {"created": created, "skipped": skipped, "problems": problems}


@bp.patch("/courses/<int:course_id>/members/<int:member_id>")
@login_required
def update_member(course_id, member_id):
    course_or_404(course_id)
    need_teacher(course_id)
    m = q1("SELECT * FROM course_members WHERE id = ? AND course_id = ?", (member_id, course_id))
    if not m:
        not_found("Участник не найден")
    d = body()
    role = d.get("role", m["role"])
    if role not in ROLES:
        bad("Неизвестная роль")
    is_active = int(bool(d.get("is_active", m["is_active"])))
    if m["role"] == "teacher" and (role != "teacher" or not is_active):
        others = q1("SELECT COUNT(*) n FROM course_members WHERE course_id = ? AND role = 'teacher' AND is_active = 1 "
                    "AND id <> ?", (course_id, member_id))["n"]
        if others == 0:
            bad("В курсе должен остаться хотя бы один преподаватель")
    if role == "student":
        gid = group_id_for(course_id, d["group_name"]) if d.get("group_name") else m["group_id"]
        if not gid:
            bad("Для студента нужна группа")
    else:
        gid = None
    staff = role != "student"
    can_create = int(bool(d.get("can_create_assignments", m["can_create_assignments"]))) if staff else 0
    can_recheck = int(bool(d.get("can_recheck", m["can_recheck"]))) if staff else 0
    exe("UPDATE course_members SET role = ?, group_id = ?, can_create_assignments = ?, can_recheck = ?, is_active = ? "
        "WHERE id = ?", (role, gid, can_create, can_recheck, is_active, member_id))
    return {"ok": True}
