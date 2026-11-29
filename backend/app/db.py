import os
import sqlite3
from datetime import datetime, timezone

from flask import current_app, g

SCHEMA_PATH = os.path.join(os.path.dirname(__file__), "schema.sql")
TS_FORMAT = "%Y-%m-%dT%H:%M:%S.%f"


def fmt_ts(dt):
    """Единый формат времени в БД: UTC, ISO 8601 с миллисекундами и Z.
    Строки в этом формате сравниваются как время, поэтому SQL-сравнения работают."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime(TS_FORMAT)[:-3] + "Z"


def now_iso():
    return fmt_ts(datetime.now(timezone.utc))


def parse_ts(value):
    """Принимает ISO-строку с часовым поясом (как из Date.toISOString) и приводит к формату БД."""
    if not value:
        return None
    s = str(value).strip().replace("Z", "+00:00")
    dt = datetime.fromisoformat(s)
    return fmt_ts(dt)


def ts_to_dt(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def connect(path):
    conn = sqlite3.connect(path, timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def migrate(conn):
    """Досоздаёт колонки, появившиеся после создания базы. Новые базы получают их из schema.sql."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(criteria)")}
    if "solution" not in cols:
        conn.execute("ALTER TABLE criteria ADD COLUMN solution TEXT")
        conn.commit()


def init_db(path):
    """Создаёт схему, если базы ещё нет. Возвращает True, если база создана сейчас."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = connect(path)
    try:
        exists = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").fetchone()
        if exists:
            migrate(conn)
            return False
        with open(SCHEMA_PATH, encoding="utf8") as f:
            conn.executescript(f.read())
        conn.execute("PRAGMA journal_mode = WAL")
        conn.commit()
        return True
    finally:
        conn.close()


def get_db():
    if "db" not in g:
        g.db = connect(current_app.config["DATABASE"])
    return g.db


def close_db(exc=None):
    conn = g.pop("db", None)
    if conn is None:
        return
    try:
        if exc is None:
            conn.commit()
        else:
            conn.rollback()
    finally:
        conn.close()


def rollback():
    conn = g.get("db")
    if conn is not None:
        conn.rollback()


def q(sql, args=(), conn=None):
    return [dict(r) for r in (conn or get_db()).execute(sql, args).fetchall()]


def q1(sql, args=(), conn=None):
    r = (conn or get_db()).execute(sql, args).fetchone()
    return dict(r) if r else None


def exe(sql, args=(), conn=None):
    return (conn or get_db()).execute(sql, args).lastrowid
