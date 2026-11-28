from flask import jsonify, request
from werkzeug.exceptions import HTTPException

from . import db


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def bad(message):
    raise ApiError(400, message)


def forbidden(message="Недостаточно прав"):
    raise ApiError(403, message)


def not_found(message="Не найдено"):
    raise ApiError(404, message)


def conflict(message):
    raise ApiError(409, message)


def register(app):
    @app.errorhandler(ApiError)
    def _api_error(e):
        db.rollback()
        return jsonify(error=e.message), e.status

    @app.errorhandler(HTTPException)
    def _http_error(e):
        db.rollback()
        if request.path.startswith("/api/"):
            msg = {404: "Не найдено", 405: "Метод не поддерживается",
                   413: "Файл слишком большой (максимум 50 МБ)"}.get(e.code, e.description)
            return jsonify(error=msg), e.code
        return e
