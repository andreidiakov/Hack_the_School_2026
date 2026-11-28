"""Общие сборщики данных о работах и проверках."""
from ..db import q, q1
from ..errors import not_found


def submission_row(sid):
    s = q1("""SELECT s.*, a.course_id, a.title AS assignment_title, a.type AS assignment_type, a.max_score,
                     a.grading_format, a.submission_deadline, a.review_deadline,
                     st.full_name AS student, st.email AS student_email, g.name AS group_name
              FROM submissions s
              JOIN assignments a ON a.id = s.assignment_id
              JOIN course_members st ON st.id = s.student_id
              LEFT JOIN course_groups g ON g.id = st.group_id
              WHERE s.id = ?""", (sid,))
    if not s:
        not_found("Работа не найдена")
    return s


def answers_of(sid):
    rows = q("""SELECT fq.id AS question_id, fq.type, fq.text AS question, fq.position,
                       fa.text_value, fa.choice_value
                FROM form_answers fa JOIN form_questions fq ON fq.id = fa.question_id
                WHERE fa.submission_id = ? ORDER BY fq.position""", (sid,))
    return [{"question_id": r["question_id"], "question": r["question"], "type": r["type"],
             "value": r["text_value"] if r["type"] == "text" else r["choice_value"]} for r in rows]


def files_of_submission(sid):
    return q("""SELECT f.id, f.name, f.mime_type, f.size_bytes, f.question_id, fq.text AS question
                FROM files f LEFT JOIN form_questions fq ON fq.id = f.question_id
                WHERE f.submission_id = ? ORDER BY f.id""", (sid,))


def review_items(rid):
    return q("""SELECT i.criterion_id, i.points, i.comment, c.title, c.max_points, c.position, c.is_active
                FROM review_item_scores i JOIN criteria c ON c.id = i.criterion_id
                WHERE i.review_id = ? ORDER BY c.position""", (rid,))


def review_full(rid):
    r = q1("""SELECT r.*, cm.full_name AS reviewer, u.telegram, u.vk
              FROM reviews r JOIN course_members cm ON cm.id = r.reviewer_id
              LEFT JOIN users u ON u.id = cm.user_id WHERE r.id = ?""", (rid,))
    if r:
        r["items"] = review_items(rid)
        r["minutes"] = minutes_between(r["started_at"], r["finished_at"])
    return r


def minutes_between(a, b):
    from ..db import ts_to_dt
    if not a or not b:
        return None
    return round((ts_to_dt(b) - ts_to_dt(a)).total_seconds() / 60, 1)


def hidden_comments_of(sid):
    return q("""SELECT h.id, h.text, h.created_at, cm.full_name AS author
                FROM hidden_comments h JOIN course_members cm ON cm.id = h.author_id
                WHERE h.submission_id = ? ORDER BY h.id""", (sid,))
