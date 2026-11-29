"""Правильные решения к задачам: хранятся отдельно от критериев, видны только сотрудникам."""
import sqlite3

from app import db
from tests.test_flow import app, c, iso, make_teacher, ok, register  # noqa: F401  (фикстуры)


def setup_course(app, c):
    T = register(c, "teacher@hse.ru", "Иванова Анна")
    make_teacher(app, "teacher@hse.ru")
    cid = ok(c.post("/api/courses", json={"title": "ДМ", "academic_year": "2026/2027", "module": 2,
                                           "groups": ["2402"]}, headers=T))["id"]
    ok(c.post(f"/api/courses/{cid}/members", json={"email": "a1@hse.ru", "full_name": "Петров", "role": "assistant"},
              headers=T))
    ok(c.post(f"/api/courses/{cid}/members/import", headers=T,
              json={"text": "ФИО;почта;группа\nАлексеев Артём;s1@edu.hse.ru;2402"}))
    return T, cid, register(c, "a1@hse.ru", "Петров"), register(c, "s1@edu.hse.ru", "Алексеев Артём")


def test_solution_visible_to_staff_only(app, c):
    T, cid, A, ST = setup_course(app, c)
    payload = {"type": "hw", "title": "ДЗ 3. Логика", "grading_format": "by_criteria", "max_score": 3,
               "submission_deadline": iso(days=2), "review_deadline": iso(days=7),
               "criteria": [{"title": "№164п", "max_points": 1, "solution": "Ответ: вывод неверен",
                             "description": "0.5 — Формализация\n−0.25 — нет области определения"},
                            {"title": "№170а", "max_points": 2, "description": "2 — верное решение"}]}
    aid = ok(c.post(f"/api/courses/{cid}/assignments", json=dict(payload, publish=True), headers=T))["id"]

    staff = ok(c.get(f"/api/assignments/{aid}", headers=A))["criteria"]
    assert staff[0]["solution"] == "Ответ: вывод неверен"
    assert staff[1]["solution"] is None
    assert staff[0]["description"].startswith("0.5 — Формализация")

    student = ok(c.get(f"/api/assignments/{aid}", headers=ST))["criteria"]
    assert [x["title"] for x in student] == ["№164п", "№170а"]
    assert all("solution" not in x for x in student)

    # правка решения после публикации попадает в историю
    crit = [dict(x) for x in staff]
    crit[1]["solution"] = "Ответ: верно"
    after = ok(c.put(f"/api/assignments/{aid}", json={"criteria": crit}, headers=T))
    assert after["criteria"][1]["solution"] == "Ответ: верно"
    assert "№170а" in after["changes"][0]["description"]


def test_old_database_gets_solution_column(tmp_path):
    path = str(tmp_path / "old.db")
    conn = sqlite3.connect(path)
    conn.executescript("CREATE TABLE users (id INTEGER PRIMARY KEY);"
                       "CREATE TABLE criteria (id INTEGER PRIMARY KEY, title TEXT, description TEXT);")
    conn.close()
    assert db.init_db(path) is False
    conn = sqlite3.connect(path)
    assert "solution" in {r[1] for r in conn.execute("PRAGMA table_info(criteria)")}
    conn.close()


def test_distribution_simulation(app, c):
    """Симуляция: 200 студентов, 8 ассистентов + старший, 12 ДЗ — работы студента не закреплены за одним проверяющим."""
    T = register(c, "teacher@hse.ru", "Иванова Анна")
    make_teacher(app, "teacher@hse.ru")
    ST = register(c, "s1@edu.hse.ru", "Студент")
    assert c.post("/api/simulation/distribution", json={}, headers=ST).status_code == 403
    r = ok(c.post("/api/simulation/distribution", json={"seed": 1}, headers=T))
    assert r["totals"] == {"submitted": 2400, "assigned": 2400, "unassigned": 0, "limit_violations": 0}
    assert sum(g["size"] for g in r["groups"]) == 200 and len(r["groups"]) == 8
    assert all(abs(g["size"] - 25) <= 5 for g in r["groups"])
    assert r["fixed"]["top_max"] == 12 and r["fixed"]["distinct_avg"] == 1
    assert r["algo"]["distinct_min"] >= 6          # каждый студент видит много разных проверяющих
    assert r["algo"]["top_max"] <= 3               # к одному и тому же — не больше трёх работ из 12
    assert max(r["algo"]["max_group_share"]) < 0.25  # ни у кого не «своя» группа
