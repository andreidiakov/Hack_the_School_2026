import mimetypes
import os
import uuid

from flask import current_app

from ..db import exe


def _root():
    return current_app.config["UPLOAD_DIR"]


def abs_path(storage_path):
    return os.path.join(_root(), storage_path)


def save_upload(fs, assignment_id=None, submission_id=None, question_id=None):
    """Сохраняет файл из формы на диск и создаёт строку в files. Возвращает id."""
    name = os.path.basename((fs.filename or "file").replace("\\", "/"))[:200] or "file"
    ext = os.path.splitext(name)[1].lower()[:10]
    folder = "assignments" if assignment_id else "submissions"
    rel = f"{folder}/{uuid.uuid4().hex}{ext}"
    full = abs_path(rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    fs.save(full)
    size = os.path.getsize(full)
    mime = fs.mimetype or mimetypes.guess_type(name)[0] or "application/octet-stream"
    return exe("INSERT INTO files (assignment_id, submission_id, question_id, name, mime_type, size_bytes, storage_path) "
               "VALUES (?, ?, ?, ?, ?, ?, ?)", (assignment_id, submission_id, question_id, name, mime, size, rel))


def save_bytes(data, name, assignment_id=None, submission_id=None, question_id=None, conn=None, upload_dir=None):
    """Для демо-данных: сохраняет готовые байты."""
    ext = os.path.splitext(name)[1].lower()
    folder = "assignments" if assignment_id else "submissions"
    rel = f"{folder}/{uuid.uuid4().hex}{ext}"
    full = os.path.join(upload_dir or _root(), rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "wb") as f:
        f.write(data)
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return exe("INSERT INTO files (assignment_id, submission_id, question_id, name, mime_type, size_bytes, storage_path) "
               "VALUES (?, ?, ?, ?, ?, ?, ?)", (assignment_id, submission_id, question_id, name, mime, len(data), rel),
               conn=conn)


def remove_from_disk(storage_path):
    try:
        os.remove(abs_path(storage_path))
    except OSError:
        pass
