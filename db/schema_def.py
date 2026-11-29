# Single source of truth for the ER diagram and the PostgreSQL DDL.
# Column tuple: (name, type, flags, default, note)
#   type: SQL type, or "->table" for a bigint FK to table(id)
#   flags: subset of {"PK","UQ","null"}; FK is implied by "->"
# Table: name, diagram column, is_prod, columns, table-level constraints, ru comment

ENUMS = [
    ("member_role", ["teacher", "senior_assistant", "assistant", "student"]),
    ("assignment_type", ["hw", "mini_test", "test"]),
    ("assignment_status", ["draft", "published", "closed"]),
    ("grading_format", ["by_criteria", "overall"]),
    ("question_type", ["file", "text", "choice"]),
    ("submission_source", ["form", "staff_upload"]),
    ("submission_status", ["submitted", "awaiting_review", "in_review", "reviewed", "rechecking"]),
    ("review_kind", ["primary", "recheck"]),
    ("review_status", ["assigned", "in_progress", "done"]),
    ("recheck_reason", ["manual", "stats", "random", "signal"]),
    ("grade_change_source", ["gradebook", "recheck"]),
    ("notification_type", ["criteria_updated", "submission_reviewed", "recheck_assigned", "appeal_answered"]),
    ("signal_status", ["new", "handled"]),
    ("appeal_type", ["question", "appeal"]),
    ("appeal_status", ["open", "answered", "closed"]),
]

SCORE = "numeric(4,2)"
TS = "timestamptz"

TABLES = [
    ("users", 0, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("email", "text", {"UQ"}, None, "почта ВШЭ, в нижнем регистре"),
        ("full_name", "text", set(), None, None),
        ("password_hash", "text", set(), None, None),
        ("telegram", "text", {"null"}, None, None),
        ("vk", "text", {"null"}, None, None),
        ("can_create_courses", "boolean", set(), "false", "ставится вручную"),
        ("created_at", TS, set(), "now()", None),
    ], ["CHECK (email = lower(email))",
        "CHECK (email LIKE '%@hse.ru' OR email LIKE '%@edu.hse.ru')"],
     "Аккаунт: один на человека, ролей не содержит"),

    ("notifications", 0, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("user_id", "->users", set(), None, None),
        ("type", "notification_type", set(), None, None),
        ("text", "text", set(), None, None),
        ("link", "text", {"null"}, None, None),
        ("created_at", TS, set(), "now()", None),
        ("read_at", TS, {"null"}, None, None),
    ], [], "Уведомления внутри системы"),

    ("courses", 1, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("title", "text", set(), None, None),
        ("academic_year", "text", set(), None, "'2026/2027'"),
        ("module", "smallint", set(), None, "1–4"),
        ("created_by", "->users", set(), None, "аккаунт с can_create_courses"),
        ("created_at", TS, set(), "now()", None),
    ], ["CHECK (module BETWEEN 1 AND 4)"], "Курс (предмет в модуле)"),

    ("course_groups", 1, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("course_id", "->courses", set(), None, None),
        ("name", "text", set(), None, "'2402'"),
    ], ["UNIQUE (course_id, name)"], "Учебные группы курса"),

    ("course_members", 1, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("course_id", "->courses", set(), None, None),
        ("group_id", "->course_groups", {"null"}, None, "только у student"),
        ("user_id", "->users", {"null"}, None, "пусто до регистрации"),
        ("email", "text", set(), None, "из импорта или приглашения"),
        ("full_name", "text", set(), None, None),
        ("role", "member_role", set(), None, None),
        ("can_create_assignments", "boolean", set(), "false", None),
        ("can_recheck", "boolean", set(), "false", None),
        ("is_active", "boolean", set(), "true", None),
        ("created_at", TS, set(), "now()", None),
    ], ["UNIQUE (course_id, email)",
        "UNIQUE (course_id, user_id)",
        "CHECK (role = 'student' OR group_id IS NULL)",
        "CHECK (email = lower(email))"],
     "Участие человека в курсе: в одном курсе ровно одна роль"),

    ("assignments", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("course_id", "->courses", set(), None, None),
        ("type", "assignment_type", set(), None, "ДЗ / МКР / КР"),
        ("title", "text", set(), None, None),
        ("description", "text", {"null"}, None, None),
        ("submission_deadline", TS, set(), None, None),
        ("review_deadline", TS, set(), None, None),
        ("grading_format", "grading_format", set(), None, None),
        ("max_score", SCORE, set(), "10", None),
        ("status", "assignment_status", set(), "'draft'", None),
        ("created_by", "->course_members", set(), None, None),
        ("created_at", TS, set(), "now()", None),
    ], ["CHECK (max_score > 0 AND max_score <= 10)",
        "CHECK (review_deadline > submission_deadline)"],
     "Задание: ДЗ, МКР или КР"),

    ("criteria", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", set(), None, None),
        ("position", "smallint", set(), None, None),
        ("title", "text", set(), None, None),
        ("description", "text", {"null"}, None, "критерии свободным текстом"),
        ("solution", "text", {"null"}, None, "правильные решения; студентам не отдаётся"),
        ("max_points", SCORE, set(), None, None),
        ("is_active", "boolean", set(), "true", None),
    ], ["UNIQUE (assignment_id, position)",
        "CHECK (max_points > 0)"],
     "Критерии; сумма max_points <= assignments.max_score — проверка в приложении"),

    ("criteria_changes", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", set(), None, None),
        ("author_id", "->course_members", set(), None, None),
        ("description", "text", set(), None, None),
        ("before", "jsonb", set(), None, "снимок критериев"),
        ("after", "jsonb", set(), None, None),
        ("changed_at", TS, set(), "now()", None),
    ], [], "Журнал изменений критериев"),

    ("submission_forms", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", {"UQ"}, None, "одна форма на задание"),
        ("token", "text", {"UQ"}, None, "часть публичной ссылки"),
        ("is_open", "boolean", set(), "true", None),
    ], [], "Форма сдачи"),

    ("form_questions", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("form_id", "->submission_forms", set(), None, None),
        ("position", "smallint", set(), None, None),
        ("type", "question_type", set(), None, None),
        ("text", "text", set(), None, None),
        ("options", "jsonb", {"null"}, None, "для choice"),
        ("is_required", "boolean", set(), "true", None),
    ], ["UNIQUE (form_id, position)",
        "CHECK ((type = 'choice') = (options IS NOT NULL))"],
     "Поля формы: файл, текст, выбор варианта"),

    ("assistant_limits", 2, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", set(), None, None),
        ("member_id", "->course_members", set(), None, "ассистент"),
        ("max_submissions", "integer", set(), None, None),
    ], ["UNIQUE (assignment_id, member_id)",
        "CHECK (max_submissions >= 0)"],
     "Лимит работ ассистента на задание"),

    ("deviation_signals", 2, True, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", set(), None, None),
        ("member_id", "->course_members", set(), None, "ассистент"),
        ("metric", "text", set(), None, None),
        ("value", "numeric", set(), None, None),
        ("status", "signal_status", set(), "'new'", None),
        ("created_at", TS, set(), "now()", None),
    ], [], "Сигналы отклонений (Прод)"),

    ("submissions", 3, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", set(), None, None),
        ("student_id", "->course_members", set(), None, "role = student"),
        ("source", "submission_source", set(), "'form'", None),
        ("status", "submission_status", set(), "'submitted'", None),
        ("final_score", SCORE, {"null"}, None, None),
        ("submitted_at", TS, set(), "now()", None),
    ], ["UNIQUE (assignment_id, student_id)",
        "CHECK (final_score IS NULL OR final_score >= 0)"],
     "Работа студента по заданию; повторная сдача перезаписывает"),

    ("form_answers", 3, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("question_id", "->form_questions", set(), None, None),
        ("text_value", "text", {"null"}, None, None),
        ("choice_value", "text", {"null"}, None, None),
    ], ["UNIQUE (submission_id, question_id)"],
     "Ответы на текстовые поля и выбор; файлы — в files"),

    ("files", 3, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("assignment_id", "->assignments", {"null"}, None, "файл задания"),
        ("submission_id", "->submissions", {"null"}, None, "файл работы"),
        ("question_id", "->form_questions", {"null"}, None, "поле типа file"),
        ("name", "text", set(), None, None),
        ("mime_type", "text", set(), None, None),
        ("size_bytes", "bigint", set(), None, None),
        ("storage_path", "text", {"UQ"}, None, None),
        ("uploaded_at", TS, set(), "now()", None),
    ], ["CHECK (num_nonnulls(assignment_id, submission_id) = 1)",
        "CHECK (question_id IS NULL OR submission_id IS NOT NULL)"],
     "Файлы в хранилище: у файла ровно один владелец"),

    ("hidden_comments", 3, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("author_id", "->course_members", set(), None, "сотрудник"),
        ("text", "text", set(), None, None),
        ("created_at", TS, set(), "now()", None),
    ], [], "Скрытые комментарии: студенту не показываются"),

    ("grade_changes", 3, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("old_score", SCORE, {"null"}, None, None),
        ("new_score", SCORE, set(), None, None),
        ("reason", "text", set(), None, None),
        ("criterion_id", "->criteria", {"null"}, None, None),
        ("source", "grade_change_source", set(), None, None),
        ("author_id", "->course_members", set(), None, None),
        ("changed_at", TS, set(), "now()", None),
    ], [], "Журнал изменений итоговой оценки"),

    ("reviews", 4, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("reviewer_id", "->course_members", set(), None, "сотрудник"),
        ("kind", "review_kind", set(), "'primary'", None),
        ("status", "review_status", set(), "'assigned'", None),
        ("assigned_by", "->course_members", {"null"}, None, "NULL = система"),
        ("assigned_at", TS, set(), "now()", None),
        ("started_at", TS, {"null"}, None, None),
        ("finished_at", TS, {"null"}, None, None),
        ("score", SCORE, {"null"}, None, None),
        ("comment", "text", {"null"}, None, None),
    ], ["CHECK (finished_at IS NULL OR started_at IS NOT NULL)",
        "CHECK (status <> 'done' OR score IS NOT NULL)"],
     "Проверка; перепроверка — ещё одна строка с kind = recheck"),

    ("review_item_scores", 4, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("review_id", "->reviews", set(), None, None),
        ("criterion_id", "->criteria", set(), None, None),
        ("points", SCORE, set(), None, None),
        ("comment", "text", {"null"}, None, None),
    ], ["UNIQUE (review_id, criterion_id)",
        "CHECK (points >= 0)"],
     "Баллы по пунктам (grading_format = by_criteria)"),

    ("rechecks", 4, False, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("first_review_id", "->reviews", set(), None, None),
        ("second_review_id", "->reviews", {"UQ"}, None, None),
        ("initiated_by", "->course_members", set(), None, None),
        ("reason", "recheck_reason", set(), None, None),
        ("final_score", SCORE, {"null"}, None, None),
        ("approved_by", "->course_members", {"null"}, None, None),
        ("approved_at", TS, {"null"}, None, None),
        ("created_at", TS, set(), "now()", None),
    ], ["CHECK (first_review_id <> second_review_id)",
        "CHECK ((approved_by IS NULL) = (approved_at IS NULL))"],
     "Перепроверка: пара проверок и утверждённая оценка"),

    ("appeals", 4, True, [
        ("id", "bigint", {"PK"}, None, None),
        ("submission_id", "->submissions", set(), None, None),
        ("student_id", "->course_members", set(), None, None),
        ("type", "appeal_type", set(), None, None),
        ("status", "appeal_status", set(), "'open'", None),
        ("created_at", TS, set(), "now()", None),
        ("closed_at", TS, {"null"}, None, None),
    ], [], "Вопросы и апелляции (Прод)"),

    ("appeal_messages", 4, True, [
        ("id", "bigint", {"PK"}, None, None),
        ("appeal_id", "->appeals", set(), None, None),
        ("author_id", "->course_members", set(), None, None),
        ("text", "text", set(), None, None),
        ("created_at", TS, set(), "now()", None),
    ], [], "Переписка по обращению (Прод)"),
]

# Ownership FKs: drawn as lines on the diagram and created ON DELETE CASCADE.
# Every other FK is a plain reference (ON DELETE RESTRICT, or SET NULL where nullable).
OWNED = {
    ("notifications", "user_id"), ("course_groups", "course_id"), ("course_members", "course_id"),
    ("assignments", "course_id"), ("criteria", "assignment_id"), ("criteria_changes", "assignment_id"),
    ("submission_forms", "assignment_id"), ("form_questions", "form_id"), ("assistant_limits", "assignment_id"),
    ("deviation_signals", "assignment_id"), ("submissions", "assignment_id"), ("form_answers", "submission_id"),
    ("files", "submission_id"), ("files", "assignment_id"), ("hidden_comments", "submission_id"),
    ("grade_changes", "submission_id"), ("reviews", "submission_id"), ("review_item_scores", "review_id"),
    ("rechecks", "submission_id"), ("appeals", "submission_id"), ("appeal_messages", "appeal_id"),
}
# Lines drawn on the diagram (child, fk column). Ownership + the two links the model hinges on.
DRAWN = [
    ("notifications", "user_id"), ("course_members", "user_id"),
    ("course_groups", "course_id"), ("course_members", "course_id"), ("course_members", "group_id"),
    ("assignments", "course_id"),
    ("criteria", "assignment_id"), ("criteria_changes", "assignment_id"), ("submission_forms", "assignment_id"),
    ("form_questions", "form_id"), ("assistant_limits", "assignment_id"), ("deviation_signals", "assignment_id"),
    ("submissions", "assignment_id"),
    ("form_answers", "submission_id"), ("files", "submission_id"), ("hidden_comments", "submission_id"),
    ("grade_changes", "submission_id"),
    ("reviews", "submission_id"), ("rechecks", "submission_id"), ("appeals", "submission_id"),
    ("review_item_scores", "review_id"), ("appeal_messages", "appeal_id"),
]

INDEXES = [
    "CREATE UNIQUE INDEX reviews_one_primary ON reviews (submission_id) WHERE kind = 'primary';",
    "CREATE INDEX reviews_reviewer_status ON reviews (reviewer_id, status);",
    "CREATE INDEX submissions_student ON submissions (student_id);",
    "CREATE INDEX course_members_user ON course_members (user_id);",
    "CREATE INDEX course_members_email ON course_members (email);",
    "CREATE INDEX notifications_unread ON notifications (user_id) WHERE read_at IS NULL;",
]


def fk_target(t):
    return t[2:] if t.startswith("->") else None


def ddl():
    out = ["-- Схема БД системы проверки ДЗ (Hooves and horns), PostgreSQL 14+",
           "-- Связи владения: ON DELETE CASCADE; прочие ссылки: RESTRICT (nullable — SET NULL).", ""]
    for name, vals in ENUMS:
        out.append(f"CREATE TYPE {name} AS ENUM (" + ", ".join(f"'{v}'" for v in vals) + ");")
    out.append("")
    for tname, _, prod, cols, cons, comment in TABLES:
        lines = []
        for c, typ, flags, default, note in cols:
            tgt = fk_target(typ)
            if "PK" in flags:
                s = f"  {c} bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY"
            else:
                s = f"  {c} {'bigint' if tgt else typ}"
                if "null" not in flags:
                    s += " NOT NULL"
                if default is not None:
                    s += f" DEFAULT {default}"
                if "UQ" in flags:
                    s += " UNIQUE"
                if tgt:
                    if (tname, c) in OWNED:
                        rule = "CASCADE"
                    elif "null" in flags:
                        rule = "SET NULL"
                    else:
                        rule = "RESTRICT"
                    s += f" REFERENCES {tgt} (id) ON DELETE {rule}"
            lines.append(s)
        for k in cons:
            lines.append("  " + k)
        out.append(f"-- {comment}")
        out.append(f"CREATE TABLE {tname} (\n" + ",\n".join(lines) + "\n);")
        out.append("")
    out.extend(INDEXES)
    out.append("")
    for tname, _, prod, cols, cons, comment in TABLES:
        out.append(f"COMMENT ON TABLE {tname} IS '{comment}';")
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    print(ddl())
