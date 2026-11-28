import hashlib
import hmac
import os
import re
from datetime import datetime, timedelta, timezone
from functools import wraps

import jwt
from flask import current_app, g, request

from .db import q1
from .errors import ApiError

ITERATIONS = 120_000
HSE_EMAIL = re.compile(r"^[a-z0-9._%+\-]+@(edu\.)?hse\.ru$")
USER_FIELDS = "id, email, full_name, telegram, vk, can_create_courses, created_at"


def norm_email(value):
    return (value or "").strip().lower()


def is_hse_email(email):
    return bool(HSE_EMAIL.match(email))


def hash_password(password):
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${dk.hex()}"


def check_password(password, stored):
    try:
        _, iterations, salt, digest = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), int(iterations))
        return hmac.compare_digest(dk.hex(), digest)
    except (ValueError, TypeError):
        return False


def make_token(user_id):
    exp = datetime.now(timezone.utc) + timedelta(days=7)
    return jwt.encode({"sub": str(user_id), "exp": exp}, current_app.config["SECRET_KEY"], algorithm="HS256")


def user_from_request():
    header = request.headers.get("Authorization", "")
    token = header[7:] if header.startswith("Bearer ") else request.args.get("token")
    if not token:
        return None
    try:
        data = jwt.decode(token, current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return q1(f"SELECT {USER_FIELDS} FROM users WHERE id = ?", (int(data["sub"]),))


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = user_from_request()
        if not user:
            raise ApiError(401, "Нужно войти")
        g.user = user
        return fn(*args, **kwargs)
    return wrapper
