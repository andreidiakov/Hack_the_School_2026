from ..db import exe, q


def notify_user(user_id, type_, text, link=None, conn=None):
    if not user_id:
        return
    exe("INSERT INTO notifications (user_id, type, text, link) VALUES (?, ?, ?, ?)",
        (user_id, type_, text, link), conn=conn)


def notify_member(member_id, type_, text, link=None, conn=None):
    rows = q("SELECT user_id FROM course_members WHERE id = ?", (member_id,), conn=conn)
    if rows:
        notify_user(rows[0]["user_id"], type_, text, link, conn=conn)


def notify_staff(course_id, type_, text, link=None, exclude_member_id=None, conn=None):
    for m in q("SELECT id, user_id FROM course_members WHERE course_id = ? AND is_active = 1 "
               "AND role IN ('teacher','senior_assistant','assistant')", (course_id,), conn=conn):
        if m["id"] != exclude_member_id:
            notify_user(m["user_id"], type_, text, link, conn=conn)
