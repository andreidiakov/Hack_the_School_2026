"""Генерирует схемы БД из db/schema_def.py.

    python tools/gen_schemas.py

Пишет:
  db/schema.postgres.sql      — целевая схема PostgreSQL (как на ER-диаграмме)
  backend/app/schema.sql      — та же схема для SQLite, на которой работает MVP
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "db"))
import schema_def as S  # noqa: E402

ENUMS = dict(S.ENUMS)
TYPE_MAP = {"bigint": "INTEGER", "integer": "INTEGER", "smallint": "INTEGER", "text": "TEXT",
            "boolean": "INTEGER", "timestamptz": "TEXT", "jsonb": "TEXT", "numeric": "REAL",
            "numeric(4,2)": "REAL"}
NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))"


def sqlite_default(d):
    if d is None:
        return None
    return {"now()": NOW, "true": "1", "false": "0"}.get(d, d)


def sqlite_check(c):
    return c.replace("num_nonnulls(assignment_id, submission_id) = 1",
                     "((assignment_id IS NOT NULL) + (submission_id IS NOT NULL)) = 1")


def sqlite_ddl():
    out = ["-- Сгенерировано tools/gen_schemas.py из db/schema_def.py. Не редактировать вручную.",
           "PRAGMA foreign_keys = ON;", ""]
    for tname, _, prod, cols, cons, comment in S.TABLES:
        lines = []
        for c, typ, flags, default, note in cols:
            tgt = S.fk_target(typ)
            if "PK" in flags:
                lines.append(f"  {c} INTEGER PRIMARY KEY AUTOINCREMENT")
                continue
            if tgt:
                st = "INTEGER"
            elif typ in ENUMS:
                st = "TEXT"
            else:
                st = TYPE_MAP[typ]
            s = f"  {c} {st}"
            if "null" not in flags:
                s += " NOT NULL"
            dv = sqlite_default(default)
            if dv is not None:
                s += f" DEFAULT {dv}"
            if "UQ" in flags:
                s += " UNIQUE"
            if typ in ENUMS:
                vals = ", ".join(f"'{v}'" for v in ENUMS[typ])
                s += f" CHECK ({c} IN ({vals}))"
            if typ == "boolean":
                s += f" CHECK ({c} IN (0, 1))"
            if tgt:
                if (tname, c) in S.OWNED:
                    rule = "CASCADE"
                elif "null" in flags:
                    rule = "SET NULL"
                else:
                    rule = "RESTRICT"
                s += f" REFERENCES {tgt} (id) ON DELETE {rule}"
            lines.append(s)
        for k in cons:
            lines.append("  " + sqlite_check(k))
        out.append(f"-- {comment}")
        out.append(f"CREATE TABLE {tname} (\n" + ",\n".join(lines) + "\n);")
        out.append("")
    for ix in S.INDEXES:
        out.append(ix.replace("CREATE INDEX ", "CREATE INDEX IF NOT EXISTS ")
                   .replace("CREATE UNIQUE INDEX ", "CREATE UNIQUE INDEX IF NOT EXISTS "))
    # индексы по внешним ключам, которые нужны частым запросам
    extra = [
        "CREATE INDEX IF NOT EXISTS reviews_submission ON reviews (submission_id);",
        "CREATE INDEX IF NOT EXISTS submissions_assignment ON submissions (assignment_id, status);",
        "CREATE INDEX IF NOT EXISTS assignments_course ON assignments (course_id);",
        "CREATE INDEX IF NOT EXISTS course_members_course ON course_members (course_id, role);",
    ]
    out.extend(extra)
    return "\n".join(out) + "\n"


if __name__ == "__main__":
    with open(os.path.join(ROOT, "db", "schema.postgres.sql"), "w", encoding="utf8") as f:
        f.write(S.ddl())
    with open(os.path.join(ROOT, "backend", "app", "schema.sql"), "w", encoding="utf8") as f:
        f.write(sqlite_ddl())
    print("ok")
