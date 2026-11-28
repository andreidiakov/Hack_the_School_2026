import io

from flask import request, send_file
from openpyxl import Workbook
from openpyxl.cell import Cell
from openpyxl.utils import get_column_letter
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.hyperlink import Hyperlink

from ..auth import login_required
from ..db import q
from ..perm import need_manager
from . import bp
from .assignments import TYPE_NAMES
from .courses import course_or_404


STATUS_NAMES = {"submitted": "Сдана", "awaiting_review": "Ждёт проверки", "in_review": "На проверке",
                "reviewed": "Проверена", "rechecking": "На перепроверке"}


def build_gradebook(course_id, group_id=None):
    cols = q("""SELECT id, type, title, max_score, submission_deadline, status FROM assignments
                WHERE course_id = ? AND status <> 'draft' AND type IN ('hw', 'test')
                ORDER BY type, submission_deadline, id""", (course_id,))
    criteria = q("""SELECT k.id, k.assignment_id, k.title, k.max_points, k.is_active
                    FROM criteria k JOIN assignments a ON a.id = k.assignment_id
                    WHERE a.course_id = ? AND a.type IN ('hw', 'test') AND a.status <> 'draft'
                      AND (k.is_active = 1 OR EXISTS (
                          SELECT 1 FROM review_item_scores i JOIN reviews r ON r.id = i.review_id
                          WHERE i.criterion_id = k.id AND r.kind = 'primary' AND r.status = 'done'))
                    ORDER BY k.assignment_id, k.is_active DESC, k.position, k.id""", (course_id,))
    by_assignment = {}
    for criterion in criteria:
        by_assignment.setdefault(criterion["assignment_id"], []).append(criterion)
    for c in cols:
        c["criteria"] = by_assignment.get(c["id"], [])
        c["type_name"] = TYPE_NAMES[c["type"]]
    args = [course_id]
    cond = ""
    if group_id:
        cond = "AND cm.group_id = ?"
        args.append(group_id)
    students = q(f"""SELECT cm.id, cm.group_id, cm.full_name, cm.email, g.name AS group_name FROM course_members cm
                     LEFT JOIN course_groups g ON g.id = cm.group_id
                     WHERE cm.course_id = ? AND cm.role = 'student' AND cm.is_active = 1 {cond}
                     ORDER BY g.name, cm.full_name""", tuple(args))
    cells = q("""SELECT s.id, s.assignment_id, s.student_id, s.status, s.final_score,
                        rv.full_name AS reviewer, CASE WHEN r.status = 'done' THEN r.score END AS primary_score,
                        (SELECT COUNT(*) FROM grade_changes gc WHERE gc.submission_id = s.id) AS changes,
                        (SELECT COUNT(*) FROM rechecks rc WHERE rc.submission_id = s.id) AS rechecks
                 FROM submissions s
                 JOIN assignments a ON a.id = s.assignment_id
                 LEFT JOIN reviews r ON r.submission_id = s.id AND r.kind = 'primary'
                 LEFT JOIN course_members rv ON rv.id = r.reviewer_id
                 WHERE a.course_id = ? AND a.status <> 'draft' AND a.type IN ('hw', 'test')""", (course_id,))
    scores = q("""SELECT r.submission_id, i.criterion_id, i.points
                  FROM review_item_scores i JOIN reviews r ON r.id = i.review_id
                  JOIN submissions s ON s.id = r.submission_id JOIN assignments a ON a.id = s.assignment_id
                  WHERE a.course_id = ? AND a.status <> 'draft' AND a.type IN ('hw', 'test')
                    AND r.kind = 'primary' AND r.status = 'done'""", (course_id,))
    by_submission = {}
    for score in scores:
        by_submission.setdefault(score["submission_id"], {})[str(score["criterion_id"])] = score["points"]
    for cell in cells:
        cell["points"] = by_submission.get(cell["id"], {})
    by = {(c["student_id"], c["assignment_id"]): c for c in cells}
    rows = []
    for st in students:
        grades = {str(a["id"]): by.get((st["id"], a["id"])) for a in cols}
        awarded = [c["final_score"] for c in grades.values() if c and c["final_score"] is not None]
        rows.append({**st, "cells": grades, "awarded_points": round(sum(awarded), 2) if awarded else None})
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
    roster_head = ["ФИО", "Группа", "Почта"]
    labels = [f"{a['type_name']}: {a['title']} (из {a['max_score']:g})" for a in cols]
    colors = {"hw": "D9EAD3", "test": "C9DAF8"}

    def add_row(sheet, values):
        cells = []
        for value in values:
            cell = Cell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)

    def header(sheet, fields, fills, row=1):
        add_row(sheet, roster_head + fields)
        sheet.freeze_panes = f"D{row + 1}"
        sheet.row_dimensions[row].height = 40
        for cell, color in zip(sheet[row], ["EEF0F4"] * 3 + fills):
            cell.font = Font(bold=True, color="213628")
            cell.alignment = Alignment(wrap_text=True, vertical="center")
            cell.fill = PatternFill("solid", fgColor=color)
            sheet.column_dimensions[cell.column_letter].width = {1: 34, 2: 13, 3: 30}.get(cell.column, 23)

    fills = [colors[a["type"]] for a in cols]
    header(ws, labels + (["Средний балл", "Набрано баллов"] if cols else []), fills + (["FFF2CC"] * 2 if cols else []))
    header(who, labels, fills)
    detail_sheets = {}
    work_numbers = {"hw": 0, "test": 0}
    for a in cols:
        work_numbers[a["type"]] += 1
        detail = wb.create_sheet(f"{a['type_name']} {work_numbers[a['type']]}")
        add_row(detail, [a["title"]])
        criteria_labels = [f"{k['title']} (из {k['max_points']:g})" + ("" if k["is_active"] else " · архив")
                           for k in a["criteria"]]
        fields = criteria_labels + ["Балл первичной проверки", "Проверяющий", "Статус", "Итог"]
        detail.merge_cells(start_row=1, start_column=1, end_row=1, end_column=3 + len(fields))
        detail["A1"].font = Font(bold=True, size=13, color="213628")
        detail["A1"].fill = PatternFill("solid", fgColor=colors[a["type"]])
        header(detail, fields, [colors[a["type"]]] * (len(fields) - 1) + ["FFF2CC"], row=2)
        detail.sheet_properties.tabColor = colors[a["type"]]
        detail_sheets[a["id"]] = detail
        # Из заголовка общей ведомости можно перейти прямо на лист работы.
        col = 3 + len(detail_sheets)
        cell = ws.cell(1, col)
        cell.hyperlink = Hyperlink(ref=cell.coordinate, location=f"'{detail.title}'!A1", tooltip=a["title"])
    def average_formula(cells):
        return f'=IF(COUNT({cells}),ROUND(AVERAGE({cells}),2),"")'

    for number, row in enumerate(rows, start=2):
        roster = [row["full_name"], row["group_name"], row["email"]]
        scores, reviewers = [], []
        for a in cols:
            c = row["cells"][str(a["id"])] or {}
            scores.append(c.get("final_score"))
            reviewers.append(c.get("reviewer"))
            points = [c.get("points", {}).get(str(k["id"])) for k in a["criteria"]]
            add_row(detail_sheets[a["id"]], roster + points + [
                c.get("primary_score"), c.get("reviewer"), STATUS_NAMES.get(c.get("status"), "Нет сдачи"),
                c.get("final_score"),
            ])
        add_row(ws, roster + scores)
        if cols:
            score_range = f"D{number}:{get_column_letter(3 + len(cols))}{number}"
            ws.cell(number, 4 + len(cols), average_formula(score_range))
            ws.cell(number, 5 + len(cols), f'=IF(COUNT({score_range}),SUM({score_range}),"")')
        add_row(who, roster + reviewers)
    for sheet in wb:
        header_row = 2 if sheet.title not in (ws.title, who.title) else 1
        sheet.auto_filter.ref = f"A{header_row}:{get_column_letter(sheet.max_column)}{sheet.max_row}"
    def add_averages(sheet, first_row, columns):
        last_row = first_row + len(rows) - 1
        sheet.cell(last_row + 1, 1, "Средний балл")
        for col in columns:
            letter = get_column_letter(col)
            cell = sheet.cell(last_row + 1, col)
            cell.value = average_formula(f"{letter}{first_row}:{letter}{last_row}")
        for cell in sheet[last_row + 1]:
            cell.fill = PatternFill("solid", fgColor="E4EFE5")
            cell.font = Font(bold=True)

    if rows and cols:
        add_averages(ws, 2, range(4, 4 + len(cols)))
        for a in cols:
            detail = detail_sheets[a["id"]]
            # Критерии и балл первичной проверки, затем отдельный окончательный итог.
            add_averages(detail, 3, [*range(4, 5 + len(a["criteria"])), detail.max_column])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    name = f"Ведомость — {course['title']}.xlsx"
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=name)
