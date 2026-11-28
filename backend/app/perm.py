from flask import g

from .db import q1
from .errors import ApiError

STAFF = ("teacher", "senior_assistant", "assistant")
MANAGERS = ("teacher", "senior_assistant")


def member_of(course_id, user_id):
    return q1("SELECT * FROM course_members WHERE course_id = ? AND user_id = ? AND is_active = 1",
              (course_id, user_id))


def need_member(course_id, roles=None):
    m = member_of(course_id, g.user["id"])
    if not m:
        raise ApiError(403, "Нет доступа к курсу")
    if roles and m["role"] not in roles:
        raise ApiError(403, "Недостаточно прав")
    return m


def need_staff(course_id):
    return need_member(course_id, STAFF)


def need_manager(course_id):
    return need_member(course_id, MANAGERS)


def need_teacher(course_id):
    return need_member(course_id, ("teacher",))


def can_create_assignments(m):
    return m["role"] in MANAGERS or bool(m["can_create_assignments"])


def can_recheck(m):
    return m["role"] in MANAGERS or bool(m["can_recheck"])


def need_creator(course_id):
    m = need_staff(course_id)
    if not can_create_assignments(m):
        raise ApiError(403, "Нет права «Создание заданий»")
    return m


def need_rechecker(course_id):
    m = need_staff(course_id)
    if not can_recheck(m):
        raise ApiError(403, "Нет права «Перепроверка»")
    return m


def flags(m):
    return {
        "is_staff": m["role"] in STAFF,
        "is_manager": m["role"] in MANAGERS,
        "is_teacher": m["role"] == "teacher",
        "can_create_assignments": can_create_assignments(m) if m["role"] in STAFF else False,
        "can_recheck": can_recheck(m) if m["role"] in STAFF else False,
    }
