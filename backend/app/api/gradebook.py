import io

from flask import request, send_file
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from ..auth import login_required
from ..db import q
from ..perm import need_manager
from . import bp
from .assignments import TYPE_NAMES
from .courses import course_or_404


def build_gradebook(course_id, group_id=None):
    cols = q("""SELECT id, type, title, max_score, submission_deadline, status FROM assignments
                WHERE course_id = ? AND status <> 'draft' ORDER BY submission_deadline, id""", (course_id,))
    for c in cols:
        c["type_name"] = TYPE_NAMES[c["type"]]
    args = [course_id]
    cond = ""
    if group_id:
        cond = "AND cm.group_id = ?"
        args.append(group_id)
    students = q(f"""SELECT cm.id, cm.full_name, cm.email, g.name AS group_name FROM course_members cm
                     LEFT JOIN course_groups g ON g.id = cm.group_id
                     WHERE cm.course_id = ? AND cm.role = 'student' AND cm.is_active = 1 {cond}
                     ORDER BY g.name, cm.full_name""", tuple(args))
    cells = q("""SELECT s.id, s.assignment_id, s.student_id, s.status, s.final_score,
                        rv.full_name AS reviewer,
                        (SELECT COUNT(*) FROM grade_changes gc WHERE gc.submission_id = s.id) AS changes,
                        (SELECT COUNT(*) FROM rechecks rc WHERE rc.submission_id = s.id) AS rechecks
                 FROM submissions s
                 JOIN assignments a ON a.id = s.assignment_id
                 LEFT JOIN reviews r ON r.submission_id = s.id AND r.kind = 'primary'
                 LEFT JOIN course_members rv ON rv.id = r.reviewer_id
                 WHERE a.course_id = ?""", (course_id,))
    by = {(c["student_id"], c["assignment_id"]): c for c in cells}
    rows = []
    for st in students:
        rows.append({**st, "cells": {str(a["id"]): by.get((st["id"], a["id"])) for a in cols}})
    return cols, rows


@bp.get("/courses/<int:course_id>/gradebook")
@login_required
def gradebook(course_id):
    course_or_404(course_id)
    need_manager(course_id)
    cols, rows = build_gradebook(course_id, request.args.get("group_id", type=int))
    return {"assignments": cols, "rows": rows}


@bp.get("/courses/<int:course_id>/gradebook.xlsx")
@login_required
def gradebook_xlsx(course_id):
    course = course_or_404(course_id)
    need_manager(course_id)
    cols, rows = build_gradebook(course_id, request.args.get("group_id", type=int))
    wb = Workbook()
    ws = wb.active
    ws.title = "Ведомость"
    who = wb.create_sheet("Кто проверял")
    head = ["ФИО", "Группа", "Почта"] + [f"{a['type_name']}: {a['title']} (из {a['max_score']:g})" for a in cols]
    for sheet in (ws, who):
        sheet.append(head)
        for cell in sheet[1]:
            cell.font = Font(bold=True)
            cell.alignment = Alignment(wrap_text=True, vertical="top")
            cell.fill = PatternFill("solid", fgColor="EEF0F4")
    for r in rows:
        scores, reviewers = [], []
        for a in cols:
            c = r["cells"][str(a["id"])]
            scores.append(c["final_score"] if c and c["final_score"] is not None else None)
            reviewers.append(c["reviewer"] if c else None)
        ws.append([r["full_name"], r["group_name"], r["email"]] + scores)
        who.append([r["full_name"], r["group_name"], r["email"]] + reviewers)
    for sheet in (ws, who):
        sheet.freeze_panes = "D2"
        for i in range(1, len(head) + 1):
            sheet.column_dimensions[get_column_letter(i)].width = 32 if i == 1 else (12 if i == 2 else 26)
        sheet.row_dimensions[1].height = 48
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    name = f"Ведомость — {course['title']}.xlsx"
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=name)
