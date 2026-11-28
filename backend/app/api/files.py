import os

from flask import request, send_file

from ..auth import login_required
from ..db import q1
from ..errors import forbidden, not_found
from ..perm import STAFF, need_member
from ..services.storage import abs_path
from . import bp


def send_stored(f):
    path = abs_path(f["storage_path"])
    if not os.path.exists(path):
        not_found("Файл не найден в хранилище")
    return send_file(path, mimetype=f["mime_type"], download_name=f["name"],
                     as_attachment=request.args.get("download") == "1")


@bp.get("/files/<int:fid>")
@login_required
def download_file(fid):
    f = q1("SELECT * FROM files WHERE id = ?", (fid,))
    if not f:
        not_found("Файл не найден")
    if f["assignment_id"]:
        a = q1("SELECT * FROM assignments WHERE id = ?", (f["assignment_id"],))
        m = need_member(a["course_id"])
        if m["role"] not in STAFF and a["status"] == "draft":
            not_found("Файл не найден")
    else:
        s = q1("SELECT s.*, a.course_id FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE s.id = ?",
               (f["submission_id"],))
        m = need_member(s["course_id"])
        if m["role"] not in STAFF and s["student_id"] != m["id"]:
            forbidden("Это чужая работа")
    return send_stored(f)
