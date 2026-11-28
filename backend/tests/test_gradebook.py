import io

from openpyxl import load_workbook

from app import create_app


def test_gradebook_sheets_and_averages(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    app = create_app({"TESTING": True, "SEED_DEMO": True, "SCHEDULER": False})
    client = app.test_client()
    login = client.post("/api/auth/login", json={"email": "teacher@hse.ru", "password": "demo12345"})
    auth = {"Authorization": "Bearer " + login.json["token"]}
    base = "/api/courses/1/gradebook"
    data = client.get(base, headers=auth).json
    assignment = data["assignments"][0]
    assert all(a["type"] in ("hw", "test") for a in data["assignments"])
    assignment_id = str(assignment["id"])
    row = next(r for r in data["rows"] if (r["cells"][assignment_id] or {}).get("points"))
    cell = row["cells"][assignment_id]
    change = client.post(f"/api/submissions/{cell['id']}/grade", headers=auth,
                         json={"new_score": 0, "reason": "Проверка нулевой оценки"})
    assert change.status_code == 200
    group = f"?group_id={row['group_id']}"
    rows = client.get(base + group, headers=auth).json["rows"]
    assert all(r["group_id"] == row["group_id"] for r in rows)
    result = client.get(base + ".xlsx" + group, headers=auth)
    book = load_workbook(io.BytesIO(result.data))
    summary = book["Ведомость"]
    index = next(n for n in range(2, len(rows) + 2) if summary.cell(n, 3).value == row["email"])
    assert summary.cell(index, 4).value == 0
    assert summary.cell(1, summary.max_column - 1).value == "Средний балл"
    assert "COUNT(" in summary.cell(index, summary.max_column - 1).value
    assert "AVERAGE(" in summary.cell(summary.max_row, 4).value
    detail = book[summary["D1"].hyperlink.location.split("'")[1]]
    assert detail["A1"].value == assignment["title"]
    assert detail.cell(index + 1, detail.max_column).value == 0
    assert detail.cell(index + 1, 4).value == cell["points"][str(assignment["criteria"][0]["id"])]
    assert detail.cell(detail.max_row, 1).value == "Средний балл"
    assert detail.freeze_panes == "D3"
