from flask import g

from ..auth import login_required
from ..db import exe, q, q1
from ..errors import bad, conflict, forbidden, not_found
from ..perm import flags, need_member, need_teacher
from . import body, bp
from .auth import memberships


def course_or_404(course_id):
    c = q1("SELECT * FROM courses WHERE id = ?", (course_id,))
    if not c:
        not_found("Курс не найден")
    return c


@bp.get("/courses")
@login_required
def list_courses():
    return {"items": memberships(g.user["id"]), "can_create_courses": bool(g.user["can_create_courses"])}


@bp.post("/courses")
@login_required
def create_course():
    if not g.user["can_create_courses"]:
        forbidden("Создавать курсы может только аккаунт с отметкой «создаёт курсы»")
    d = body()
    title = (d.get("title") or "").strip()
    year = (d.get("academic_year") or "").strip()
    try:
        module = int(d.get("module"))
    except (TypeError, ValueError):
        module = 0
    if not title:
        bad("Укажите название курса")
    if not year:
        bad("Укажите учебный год")
    if module not in (1, 2, 3, 4):
        bad("Модуль — от 1 до 4")
    cid = exe("INSERT INTO courses (title, academic_year, module, created_by) VALUES (?, ?, ?, ?)",
              (title, year, module, g.user["id"]))
    names = []
    for n in d.get("groups") or []:
        n = str(n).strip()
        if n and n not in names:
            names.append(n)
            exe("INSERT INTO course_groups (course_id, name) VALUES (?, ?)", (cid, n))
    exe("INSERT INTO course_members (course_id, user_id, email, full_name, role) VALUES (?, ?, ?, ?, 'teacher')",
        (cid, g.user["id"], g.user["email"], g.user["full_name"]))
    return {"id": cid}


@bp.get("/courses/<int:course_id>")
@login_required
def get_course(course_id):
    c = course_or_404(course_id)
    m = need_member(course_id)
    groups = q("SELECT id, name FROM course_groups WHERE course_id = ? ORDER BY name", (course_id,))
    seniors = q("""SELECT cm.full_name, u.telegram, u.vk, cm.email FROM course_members cm
                   LEFT JOIN users u ON u.id = cm.user_id
                   WHERE cm.course_id = ? AND cm.role = 'senior_assistant' AND cm.is_active = 1""", (course_id,))
    return {"course": c, "groups": groups, "me": m, "perm": flags(m), "seniors": seniors}


@bp.post("/courses/<int:course_id>/groups")
@login_required
def add_group(course_id):
    course_or_404(course_id)
    need_teacher(course_id)
    name = (body().get("name") or "").strip()
    if not name:
        bad("Укажите номер группы")
    if q1("SELECT id FROM course_groups WHERE course_id = ? AND name = ?", (course_id, name)):
        conflict("Такая группа уже есть")
    return {"id": exe("INSERT INTO course_groups (course_id, name) VALUES (?, ?)", (course_id, name))}
