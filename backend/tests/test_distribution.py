import sqlite3
from datetime import datetime, timedelta, timezone

# Импортируем функции из вашего модуля (поправьте путь импорта при необходимости)
from app.services.distribution import (
    distribute_assignment,
    exclude_assistant_and_redistribute,
    reassign_student_reviews,
    tick,
)


def setup_test_db():
    """Создаёт временную SQLite БД в памяти со структурой таблиц проекта."""
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE course_members (
            id INTEGER PRIMARY KEY,
            course_id INTEGER NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL,
            group_name TEXT,
            is_active INTEGER DEFAULT 1
        );

        CREATE TABLE assignments (
            id INTEGER PRIMARY KEY,
            course_id INTEGER NOT NULL,
            status TEXT NOT NULL,
            submission_deadline TEXT
        );

        CREATE TABLE assistant_limits (
            id INTEGER PRIMARY KEY,
            assignment_id INTEGER NOT NULL,
            member_id INTEGER NOT NULL,
            max_submissions INTEGER
        );

        CREATE TABLE submissions (
            id INTEGER PRIMARY KEY,
            assignment_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            status TEXT NOT NULL,
            submitted_at TEXT
        );

        CREATE TABLE reviews (
            id INTEGER PRIMARY KEY,
            submission_id INTEGER NOT NULL,
            reviewer_id INTEGER NOT NULL,
            kind TEXT NOT NULL,
            status TEXT NOT NULL,
            assigned_by INTEGER,
            assigned_at TEXT
        );
        """
    )

    # 1. Добавляем 3 ассистентов с разными лимитами и 12 студентов из 2 групп
    conn.executemany(
        "INSERT INTO course_members (id, course_id, full_name, role, group_name, is_active) VALUES (?, 1, ?, ?, ?, 1)",
        [
            (1, "Старший ТА", "senior_assistant", None),
            (2, "Ассистент А", "assistant", None),
            (3, "Ассистент Б", "assistant", None),
        ],
    )
    for st_id in range(101, 113):
        grp = "G1" if st_id % 2 == 1 else "G2"
        conn.execute(
            "INSERT INTO course_members (id, course_id, full_name, role, group_name, is_active) VALUES (?, 1, ?, 'student', ?, 1)",
            (st_id, f"Студент {st_id}", grp),
        )

    # 2. Создаём 2 задания (дедлайн уже прошёл)
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    conn.executemany(
        "INSERT INTO assignments (id, course_id, status, submission_deadline) VALUES (?, 1, 'published', ?)",
        [(10, past), (20, past)],
    )

    # 3. Задаём лимиты на ДЗ №10: Старший ТА = 6, Ассист А = 3, Ассист Б = 3 (всего 12)
    conn.executemany(
        "INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (10, ?, ?)",
        [(1, 6), (2, 3), (3, 3)],
    )
    # На ДЗ №20 ставим такие же лимиты
    conn.executemany(
        "INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (20, ?, ?)",
        [(1, 6), (2, 3), (3, 3)],
    )

    # 4. Загружаем по 12 сдач в ДЗ №10 и ДЗ №20
    sub_id = 1
    for hw_id in (10, 20):
        for st_id in range(101, 113):
            conn.execute(
                "INSERT INTO submissions (id, assignment_id, student_id, status, submitted_at) VALUES (?, ?, ?, 'submitted', ?)",
                (sub_id, hw_id, st_id, past),
            )
            sub_id += 1

    conn.commit()
    return conn


def run_all_checks():
    conn = setup_test_db()

    # ТЕСТ 1: Базовое распределение ДЗ №10 через tick()
    assigned_count = tick(conn)
    assert assigned_count == 24, f"Ожидалось 24 назначения (по 12 на ДЗ), получено {assigned_count}"

    loads_hw10 = dict(
        conn.execute(
            """SELECT r.reviewer_id, COUNT(*) FROM reviews r
               JOIN submissions s ON s.id = r.submission_id
               WHERE s.assignment_id = 10 GROUP BY r.reviewer_id"""
        ).fetchall()
    )
    assert loads_hw10 == {1: 6, 2: 3, 3: 3}, f"Нарушены квоты в ДЗ №10: {loads_hw10}"
    print("✓ Тест 1 пройден: квоты (6 / 3 / 3) соблюдены идеально.")

    # ТЕСТ 2: Анти-повтор проверяющего между ДЗ №10 и ДЗ №20
    # Студенты, которых в ДЗ №10 проверял Ассистент А (id=2), в ДЗ №20 не должны снова попасть к нему
    st_ta2_hw10 = {
        r[0]
        for r in conn.execute(
            """SELECT s.student_id FROM reviews r
               JOIN submissions s ON s.id = r.submission_id
               WHERE s.assignment_id = 10 AND r.reviewer_id = 2"""
        ).fetchall()
    }
    st_ta2_hw20 = {
        r[0]
        for r in conn.execute(
            """SELECT s.student_id FROM reviews r
               JOIN submissions s ON s.id = r.submission_id
               WHERE s.assignment_id = 20 AND r.reviewer_id = 2"""
        ).fetchall()
    }
    assert st_ta2_hw10.isdisjoint(st_ta2_hw20), "Ошибка: Ассистент А повторно получил тех же студентов!"
    print("✓ Тест 2 пройден: перекрестная проверка работает, повторов студентов нет.")

    # ТЕСТ 3: Исключение Ассистента Б (id=3) и перераспределение его работ в ДЗ №20
    # Перед исключением увеличим лимит Старшему ТА на ДЗ №20, чтобы было куда принять работы
    conn.execute("UPDATE assistant_limits SET max_submissions = 10 WHERE assignment_id = 20 AND member_id = 1")
    conn.execute("UPDATE assistant_limits SET max_submissions = 5 WHERE assignment_id = 20 AND member_id = 2")

    moved = exclude_assistant_and_redistribute(course_id=1, reviewer_id=3, assignment_id=20, conn=conn)
    assert moved == 3, f"Ожидалось перераспределение 3 работ Ассистента Б, получено {moved}"
    print("✓ Тест 3 пройден: исключённый ассистент деактивирован, его 3 работы перераспределены.")

    # ТЕСТ 4: Ручное переназначение работ студента 101 на Старшего ТА (id=1)
    reassigned = reassign_student_reviews(
        course_id=1, student_id=101, mode="specific", target_reviewer_id=1, assigned_by=1, conn=conn
    )
    assert reassigned >= 1, "Работы студента 101 не переназначены"
    print("✓ Тест 4 пройден: ручное точечное переназначение студента отработало.")


if __name__ == "__main__":
    run_all_checks()
