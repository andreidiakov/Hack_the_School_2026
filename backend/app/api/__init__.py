from flask import Blueprint, request

bp = Blueprint("api", __name__, url_prefix="/api")


def body():
    return request.get_json(silent=True) or {}


@bp.get("/health")
def health():
    return {"ok": True}


# регистрация маршрутов
from . import (assignments, auth, courses, distribution, files, gradebook, members,  # noqa: E402,F401
               public, rechecks, reviews, simulation, stats, student, submissions)
