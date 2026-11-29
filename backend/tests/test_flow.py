"""Сквозной сценарий MVP: курс → участники → задание → сдача по ссылке → распределение → проверка →
перепроверка → ведомость → статистика. Плюс проверки прав и правил учётки."""
import io
from datetime import datetime, timedelta, timezone

import pytest
from openpyxl import load_workbook

from app import create_app


def iso(**kw):
    return (datetime.now(timezone.utc) + timedelta(**kw)).isoformat().replace("+00:00", "Z")


@pytest.fixture()
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    app = create_app({"TESTING": True, "SEED_DEMO": False, "SCHEDULER": False, "SECRET_KEY": "test-secret-key-for-pytest-only-0123456789"})
    return app


@pytest.fixture()
def c(app):
    return app.test_client()


def register(c, email, name="Тест Тестович", password="password123"):
    r = c.post("/api/auth/register", json={"email": email, "full_name": name, "password": password})
    assert r.status_code == 200, r.get_json()
    return {"Authorization": "Bearer " + r.get_json()["token"]}


def make_teacher(app, email):
    from app import db
    conn = db.connect(app.config["DATABASE"])
    conn.execute("UPDATE users SET can_create_courses = 1 WHERE email = ?", (email,))
    conn.commit()
    conn.close()


def ok(r, code=200):
    assert r.status_code == code, (r.status_code, r.get_json())
    return r.get_json()


def test_register_rules(c):
    r = c.post("/api/auth/register", json={"email": "x@gmail.com", "full_name": "X", "password": "password123"})
    assert r.status_code == 400
    register(c, "Ivan@HSE.ru")
    r = c.post("/api/auth/register", json={"email": "ivan@hse.ru", "full_name": "X", "password": "password123"})
    assert r.status_code == 409
    r = c.post("/api/auth/login", json={"email": "ivan@hse.ru", "password": "wrong-pass"})
    assert r.status_code == 401
    assert c.get("/api/me").status_code == 401


def test_full_flow(app, c):
    T = register(c, "teacher@hse.ru", "Иванова Анна")
    make_teacher(app, "teacher@hse.ru")
    cid = ok(c.post("/api/courses", json={"title": "ДМ", "academic_year": "2026/2027", "module": 2,
                                           "groups": ["2402", "2405"]}, headers=T))["id"]

    # сотрудники и студенты; второй преподаватель — можно
    for email, name, role in [("teacher2@hse.ru", "Волков", "teacher"), ("senior@hse.ru", "Смирнов", "senior_assistant"),
                              ("a1@hse.ru", "Петров", "assistant"), ("a2@hse.ru", "Кузнецова", "assistant")]:
        ok(c.post(f"/api/courses/{cid}/members", json={"email": email, "full_name": name, "role": role}, headers=T))
    res = ok(c.post(f"/api/courses/{cid}/members/import", headers=T, json={"text":
          "ФИО;почта;группа\nАлексеев Артём;s1@edu.hse.ru;2402\nБелова Дарья;s2@edu.hse.ru;2402\n"
          "Гусев Илья;s3@edu.hse.ru;2405\nЕршова Мария;s4@edu.hse.ru;2405\nплохая;x@gmail.com;2402"}))
    assert res["created"] == 4 and len(res["problems"]) == 1
    # в одном курсе одна роль
    r = c.post(f"/api/courses/{cid}/members", json={"email": "s1@edu.hse.ru", "full_name": "A", "role": "assistant"},
               headers=T)
    assert r.status_code == 409
    # у ассистента нет группы
    members = ok(c.get(f"/api/courses/{cid}/members", headers=T))["items"]
    a1 = next(m for m in members if m["email"] == "a1@hse.ru")
    assert a1["group_id"] is None and not a1["registered"]

    # регистрация привязывает участие
    S = register(c, "senior@hse.ru", "Смирнов")
    A1 = register(c, "a1@hse.ru", "Петров")
    A2 = register(c, "a2@hse.ru", "Кузнецова")
    ST = register(c, "s1@edu.hse.ru", "Алексеев Артём")
    assert ok(c.get("/api/me", headers=A1))["memberships"][0]["role"] == "assistant"

    # студент не видит участников и не может создавать задания
    assert c.get(f"/api/courses/{cid}/members", headers=ST).status_code == 403
    payload = {"type": "hw", "title": "ДЗ 1", "description": "Условие", "grading_format": "by_criteria",
               "max_score": 10, "submission_deadline": iso(days=2), "review_deadline": iso(days=7),
               "criteria": [{"title": "Решение", "max_points": 6}, {"title": "Оформление", "max_points": 4}],
               "questions": [{"type": "file", "text": "Файл", "is_required": True},
                             {"type": "choice", "text": "Вариант", "options": ["1", "2"], "is_required": True}]}
    assert c.post(f"/api/courses/{cid}/assignments", json=payload, headers=A1).status_code == 403
    bad = dict(payload, criteria=[{"title": "Решение", "max_points": 8}, {"title": "Оформление", "max_points": 4}])
    assert c.post(f"/api/courses/{cid}/assignments", json=bad, headers=T).status_code == 400
    aid = ok(c.post(f"/api/courses/{cid}/assignments", json=dict(payload, publish=True), headers=T))["id"]
    ok(c.post(f"/api/assignments/{aid}/files", headers=T, content_type="multipart/form-data",
              data={"files": (io.BytesIO("условие".encode()), "условие.txt")}))
    a = ok(c.get(f"/api/assignments/{aid}", headers=T))
    token = a["form"]["token"]
    qfile, qchoice = a["questions"][0]["id"], a["questions"][1]["id"]

    # лимиты задаются до сдач: работы распределяются в момент сдачи.
    # Петрову — одна работа, старший ассистент в этом задании не проверяет.
    senior = next(m for m in members if m["email"] == "senior@hse.ru")
    ok(c.put(f"/api/assignments/{aid}/limits", json={"member_id": a1["id"], "max_submissions": 1}, headers=S))
    ok(c.put(f"/api/assignments/{aid}/limits", json={"member_id": senior["id"], "max_submissions": 0}, headers=S))

    # публичная форма: студент выбирает себя
    form = ok(c.get(f"/api/public/forms/{token}"))
    studs = {s["full_name"]: s["id"] for g in form["groups"] for s in g["students"]}
    assert len(studs) == 4
    r = c.post(f"/api/public/forms/{token}/submit", content_type="multipart/form-data",
               data={"member_id": studs["Алексеев Артём"], f"q_{qchoice}": "1"})
    assert r.status_code == 400  # нет файла
    for name in studs:
        ok(c.post(f"/api/public/forms/{token}/submit", content_type="multipart/form-data",
                  data={"member_id": studs[name], f"q_{qchoice}": "2",
                        f"f_{qfile}": (io.BytesIO(name.encode()), "решение.txt")}))
    # каждая работа получила проверяющего сразу при сдаче, до дедлайна
    d = ok(c.get(f"/api/assignments/{aid}/distribution", headers=S))
    assert all(x["review_id"] for x in d["submissions"])
    # пересдача, пока проверку не начали, разрешена и остаётся у того же проверяющего
    before = {x["student"]: x["reviewer_id"] for x in d["submissions"]}
    ok(c.post(f"/api/public/forms/{token}/submit", content_type="multipart/form-data",
              data={"member_id": studs["Алексеев Артём"], f"q_{qchoice}": "1",
                    f"f_{qfile}": (io.BytesIO(b"v2"), "v2.txt")}))
    # вручную распределять нечего
    assert ok(c.post(f"/api/assignments/{aid}/distribute", headers=S)) == {"assigned": 0, "left": 0}
    d = ok(c.get(f"/api/assignments/{aid}/distribution", headers=S))
    assert {x["student"]: x["reviewer_id"] for x in d["submissions"]} == before
    by = {r["full_name"]: r["assigned"] for r in d["reviewers"]}
    assert by["Петров"] == 1 and by["Кузнецова"] == 3

    # ассистент проверяет свою очередь
    q2 = ok(c.get(f"/api/courses/{cid}/my-reviews", headers=A2))
    assert q2["left"] == 3
    rid = ok(c.get(f"/api/courses/{cid}/my-reviews/next", headers=A2))["review_id"]
    rv = ok(c.get(f"/api/reviews/{rid}", headers=A2))
    assert rv["editable"] and rv["submission"]["files"]
    crit = rv["assignment"]["criteria"]
    # чужую проверку открыть нельзя
    assert c.get(f"/api/reviews/{rid}", headers=A1).status_code == 403
    r = c.put(f"/api/reviews/{rid}", headers=A2, json={"items": [{"criterion_id": crit[0]["id"], "points": 7}]})
    assert r.status_code == 400  # больше максимума
    r = c.put(f"/api/reviews/{rid}", headers=A2,
              json={"items": [{"criterion_id": crit[0]["id"], "points": 5}], "finish": True})
    assert r.status_code == 400  # не все пункты
    ok(c.put(f"/api/reviews/{rid}", headers=A2, json={"items": [
        {"criterion_id": crit[0]["id"], "points": 6, "comment": None},
        {"criterion_id": crit[1]["id"], "points": 4}], "comment": "Отлично", "finish": True}))
    for other in [i for i in q2["items"] if i["id"] != rid]:
        c.get(f"/api/reviews/{other['id']}", headers=A2)
        ok(c.put(f"/api/reviews/{other['id']}", headers=A2, json={"items": [
            {"criterion_id": crit[0]["id"], "points": 6}, {"criterion_id": crit[1]["id"], "points": 3.5}],
            "finish": True}))
    rid1 = ok(c.get(f"/api/courses/{cid}/my-reviews/next", headers=A1))["review_id"]
    c.get(f"/api/reviews/{rid1}", headers=A1)
    ok(c.put(f"/api/reviews/{rid1}", headers=A1, json={"items": [
        {"criterion_id": crit[0]["id"], "points": 3, "comment": "Ошибка в п. 2"},
        {"criterion_id": crit[1]["id"], "points": 2}], "finish": True}))

    # пересдать проверенную работу нельзя
    gb = ok(c.get(f"/api/courses/{cid}/gradebook", headers=T))
    assert all(cell and cell["status"] == "reviewed" for row in gb["rows"] for cell in row["cells"].values())

    # студент видит свою оценку, но не чужую работу
    sc = ok(c.get("/api/student/courses", headers=ST))
    task = sc["courses"][0]["assignments"][0]
    mine = ok(c.get(f"/api/submissions/{task['submission_id']}", headers=ST))
    assert mine["review"] and mine["final_score"] is not None and "hidden_comments" not in mine
    other_sid = next(cell["id"] for row in gb["rows"] for cell in row["cells"].values()
                     if cell["id"] != task["submission_id"])
    assert c.get(f"/api/submissions/{other_sid}", headers=ST).status_code == 403
    r = c.post(f"/api/public/forms/{token}/submit", content_type="multipart/form-data",
               data={"member_id": studs["Алексеев Артём"], f"q_{qchoice}": "1",
                     f"f_{qfile}": (io.BytesIO(b"v3"), "v3.txt")})
    assert r.status_code == 409

    # статистика и перепроверка работ Кузнецовой
    st = ok(c.get(f"/api/courses/{cid}/stats", headers=S))
    kuz = next(r for r in st["reviewers"] if r["full_name"] == "Кузнецова")
    assert kuz["done"] == 3 and kuz["deviation"] > 0
    kuz_subs = [cell["id"] for row in gb["rows"] for cell in row["cells"].values() if cell["reviewer"] == "Кузнецова"]
    # нельзя назначить того же проверяющего
    res = ok(c.post(f"/api/courses/{cid}/rechecks", headers=S,
                    json={"submission_ids": kuz_subs[:1], "reviewer_member_id": next(
                        m["id"] for m in members if m["email"] == "a2@hse.ru")}))
    assert res["created"] == 0 and res["problems"]
    res = ok(c.post(f"/api/courses/{cid}/rechecks", headers=S,
                    json={"submission_ids": kuz_subs[:1], "reviewer_member_id": a1["id"], "reason": "stats"}))
    assert res["created"] == 1
    # второй проверяющий (с правом «Перепроверка») не видит первую оценку, пока не закончит
    ok(c.patch(f"/api/courses/{cid}/members/{a1['id']}", json={"can_recheck": True}, headers=T))
    rc = ok(c.get(f"/api/courses/{cid}/rechecks", headers=A1))["items"][0]
    assert rc["first_score"] is None and rc["state"] == "waiting"
    rr = ok(c.get(f"/api/courses/{cid}/my-reviews?status=recheck", headers=A1))["items"][0]
    c.get(f"/api/reviews/{rr['id']}", headers=A1)
    ok(c.put(f"/api/reviews/{rr['id']}", headers=A1, json={"items": [
        {"criterion_id": crit[0]["id"], "points": 4}, {"criterion_id": crit[1]["id"], "points": 3}], "finish": True}))
    detail = ok(c.get(f"/api/rechecks/{rc['id']}", headers=S))
    assert detail["can_approve"] and detail["first"]["score"] in (10, 9.5)
    ok(c.post(f"/api/rechecks/{rc['id']}/approve", headers=S, json={"final_score": 7.5}))
    card = ok(c.get(f"/api/submissions/{kuz_subs[0]}", headers=T))
    assert card["final_score"] == 7.5 and card["grade_changes"][0]["source"] == "recheck"

    # корректировка из ведомости, скрытый комментарий, выгрузка
    ok(c.post(f"/api/submissions/{kuz_subs[1]}/grade", headers=T, json={"new_score": 8, "reason": "Апелляция"}))
    assert c.post(f"/api/submissions/{kuz_subs[1]}/grade", headers=A2,
                  json={"new_score": 9, "reason": "x"}).status_code == 403
    ok(c.post(f"/api/submissions/{kuz_subs[1]}/hidden-comments", headers=A2, json={"text": "Проверить ещё раз"}))
    x = c.get(f"/api/courses/{cid}/gradebook.xlsx", headers=T)
    assert x.status_code == 200
    wb = load_workbook(io.BytesIO(x.data))
    assert wb["Ведомость"].max_row == 6
    assert wb["Ведомость"]["A6"].value == "Средний балл"

    # изменение критериев после публикации — журнал и уведомления
    a = ok(c.get(f"/api/assignments/{aid}", headers=T))
    crit_payload = [{"id": c0["id"], "title": c0["title"], "max_points": c0["max_points"]} for c0 in a["criteria"]]
    crit_payload[1]["description"] = "Без обозначений — минус балл"
    ok(c.put(f"/api/assignments/{aid}", headers=T, json={"criteria": crit_payload}))
    a = ok(c.get(f"/api/assignments/{aid}", headers=T))
    assert a["changes"] and "Оформление" in a["changes"][0]["description"]
    notes = ok(c.get("/api/notifications", headers=A1))["items"]
    assert any(n["type"] == "criteria_updated" for n in notes)
    # поля формы после сдач менять нельзя
    r = c.put(f"/api/assignments/{aid}", headers=T, json={"questions": [{"type": "text", "text": "Новое"}]})
    assert r.status_code == 400


def test_late_submission_distributed_on_arrival(app, c):
    T = register(c, "t@hse.ru", "T")
    make_teacher(app, "t@hse.ru")
    cid = ok(c.post("/api/courses", json={"title": "К", "academic_year": "2026/2027", "module": 1,
                                           "groups": ["1"]}, headers=T))["id"]
    ok(c.post(f"/api/courses/{cid}/members", json={"email": "a@hse.ru", "full_name": "A", "role": "assistant"},
              headers=T))
    ok(c.post(f"/api/courses/{cid}/members", json={"email": "s@edu.hse.ru", "full_name": "S", "role": "student",
                                                    "group_name": "1"}, headers=T))
    aid = ok(c.post(f"/api/courses/{cid}/assignments", headers=T, json={
        "type": "mini_test", "title": "МКР", "grading_format": "overall", "max_score": 10, "publish": True,
        "submission_deadline": iso(days=-1), "review_deadline": iso(days=3),
        "questions": [{"type": "text", "text": "Ответ", "is_required": True}]}))["id"]
    a = ok(c.get(f"/api/assignments/{aid}", headers=T))
    form = ok(c.get(f"/api/public/forms/{a['form']['token']}"))
    sid = form["groups"][0]["students"][0]["id"]
    res = ok(c.post(f"/api/public/forms/{a['form']['token']}/submit", content_type="multipart/form-data",
                    data={"member_id": sid, f"q_{a['questions'][0]['id']}": "42"}))
    assert res["late"]
    d = ok(c.get(f"/api/assignments/{aid}/distribution", headers=T))
    assert d["submissions"][0]["reviewer"] == "A"


def test_last_teacher_cannot_be_removed(app, c):
    T = register(c, "t@hse.ru", "T")
    make_teacher(app, "t@hse.ru")
    cid = ok(c.post("/api/courses", json={"title": "К", "academic_year": "2026/2027", "module": 1}, headers=T))["id"]
    me = ok(c.get(f"/api/courses/{cid}", headers=T))["me"]
    r = c.patch(f"/api/courses/{cid}/members/{me['id']}", json={"role": "assistant"}, headers=T)
    assert r.status_code == 400


def test_demo_seed(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    app = create_app({"TESTING": True, "SCHEDULER": False, "SEED_DEMO": True})
    c = app.test_client()
    tok = ok(c.post("/api/auth/login", json={"email": "senior@hse.ru", "password": "demo12345"}))["token"]
    me = ok(c.get("/api/me", headers={"Authorization": "Bearer " + tok}))
    roles = {m["title"]: m["role"] for m in me["memberships"]}
    assert roles == {"Дискретная математика": "senior_assistant", "Теория вероятностей": "student"}
