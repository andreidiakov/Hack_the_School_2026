from flask import g

from ..auth import (USER_FIELDS, check_password, hash_password, is_hse_email, login_required, make_token,
                    norm_email)
from ..db import exe, now_iso, q, q1
from ..errors import ApiError, bad
from . import body, bp


def memberships(user_id):
    return q("""SELECT cm.id AS member_id, cm.course_id, cm.role, cm.can_create_assignments, cm.can_recheck,
                       c.title, c.academic_year, c.module, g.name AS group_name
                FROM course_members cm
                JOIN courses c ON c.id = cm.course_id
                LEFT JOIN course_groups g ON g.id = cm.group_id
                WHERE cm.user_id = ? AND cm.is_active = 1
                ORDER BY c.academic_year DESC, c.module DESC, c.title""", (user_id,))


@bp.post("/auth/register")
def register():
    d = body()
    email = norm_email(d.get("email"))
    full_name = (d.get("full_name") or "").strip()
    password = d.get("password") or ""
    if not is_hse_email(email):
        bad("Нужна почта ВШЭ: @hse.ru или @edu.hse.ru")
    if not full_name:
        bad("Укажите ФИО")
    if len(password) < 8:
        bad("Пароль — не короче 8 символов")
    if q1("SELECT id FROM users WHERE email = ?", (email,)):
        raise ApiError(409, "Аккаунт с этой почтой уже есть — войдите")
    uid = exe("INSERT INTO users (email, full_name, password_hash) VALUES (?, ?, ?)",
              (email, full_name, hash_password(password)))
    # привязываем все участия в курсах, созданные по этой почте до регистрации
    exe("UPDATE course_members SET user_id = ? WHERE email = ? AND user_id IS NULL", (uid, email))
    return {"token": make_token(uid)}


@bp.post("/auth/login")
def login():
    d = body()
    email = norm_email(d.get("email"))
    u = q1("SELECT id, password_hash FROM users WHERE email = ?", (email,))
    if not u or not check_password(d.get("password") or "", u["password_hash"]):
        raise ApiError(401, "Неверная почта или пароль")
    return {"token": make_token(u["id"])}


@bp.get("/me")
@login_required
def me():
    unread = q1("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL", (g.user["id"],))["n"]
    return {"user": g.user, "memberships": memberships(g.user["id"]), "unread": unread}


@bp.patch("/me")
@login_required
def update_me():
    d = body()
    fields = {}
    if "full_name" in d:
        name = (d.get("full_name") or "").strip()
        if not name:
            bad("ФИО не может быть пустым")
        fields["full_name"] = name
    for k in ("telegram", "vk"):
        if k in d:
            v = (d.get(k) or "").strip()
            fields[k] = v[:200] or None
    if fields:
        sets = ", ".join(f"{k} = ?" for k in fields)
        exe(f"UPDATE users SET {sets} WHERE id = ?", (*fields.values(), g.user["id"]))
    return {"user": q1(f"SELECT {USER_FIELDS} FROM users WHERE id = ?", (g.user["id"],))}


@bp.get("/notifications")
@login_required
def notifications():
    return {"items": q("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50", (g.user["id"],))}


@bp.post("/notifications/read")
@login_required
def notifications_read():
    exe("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", (now_iso(), g.user["id"]))
    return {"ok": True}
