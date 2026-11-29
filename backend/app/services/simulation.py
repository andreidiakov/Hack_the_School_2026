"""Симуляция распределения: модельный курс во временной базе в памяти, настоящий алгоритм распределения.

Нужна, чтобы показать преподавателю, что работы студента не закреплены за одним ассистентом
и группы не «прилипают» к проверяющим — в сравнении со схемой «ассистент закреплён за группой».
Рабочая база не затрагивается.
"""
import random
import statistics
from collections import Counter
from datetime import datetime, timedelta, timezone

from .. import db
from .distribution import distribute_assignment

LIMIT_SCENARIOS = ("none", "realistic")


def _clamp(v, lo, hi):
    return max(lo, min(hi, v))


def _group_sizes(students, groups, spread, rng):
    """Размеры групп: среднее ± spread, в сумме ровно students."""
    avg = students / groups
    sizes = [max(1, round(avg + rng.uniform(-spread, spread))) for _ in range(groups)]
    while sum(sizes) != students:
        i = rng.randrange(groups)
        if sum(sizes) > students and sizes[i] > max(1, avg - spread):
            sizes[i] -= 1
        elif sum(sizes) < students and sizes[i] < avg + spread:
            sizes[i] += 1
    return sizes


def _limits(scenario, assistants, seniors, hws, rng):
    """Лимиты на задания: старший проверяет немного, у пары ассистентов иногда лимит, кто-то пропускает ДЗ."""
    out = []
    if scenario != "realistic":
        return out
    for hw in range(hws):
        for senior in seniors:
            out.append({"hw": hw, "member": senior, "limit": 10, "why": "старший проверяет немного"})
    for hw in rng.sample(range(hws), k=min(4, hws)):
        for a in rng.sample(assistants, k=min(2, len(assistants))):
            out.append({"hw": hw, "member": a, "limit": 12, "why": "лимит на задание"})
    if hws > 1 and assistants:
        out.append({"hw": rng.randrange(hws), "member": rng.choice(assistants), "limit": 0, "why": "не проверяет это ДЗ"})
    # одна и та же пара (ДЗ, ассистент) — последний лимит главный
    seen = {}
    for x in out:
        seen[(x["hw"], x["member"])] = x
    return list(seen.values())


def run_simulation(students=200, assistants=8, seniors=1, groups=8, hws=12, spread=5, limits="realistic",
                   seed=42, participation=1.0):
    students = _clamp(int(students), 10, 1000)
    assistants = _clamp(int(assistants), 1, 30)
    seniors = _clamp(int(seniors), 0, 5)
    groups = _clamp(int(groups), 1, min(30, students))
    hws = _clamp(int(hws), 1, 30)
    spread = _clamp(int(spread), 0, 30)
    participation = _clamp(float(participation), 0.1, 1.0)
    if limits not in LIMIT_SCENARIOS:
        limits = "realistic"
    rng = random.Random(int(seed))

    conn = db.connect(":memory:")
    with open(db.SCHEMA_PATH, encoding="utf8") as f:
        conn.executescript(f.read())
    x = lambda sql, args=(): conn.execute(sql, args).lastrowid  # noqa: E731

    uid = x("INSERT INTO users (email, full_name, password_hash) VALUES ('sim@hse.ru', 'Симуляция', '-')")
    cid = x("INSERT INTO courses (title, academic_year, module, created_by) VALUES ('Симуляция', '2026/2027', 2, ?)", (uid,))
    teacher = x("INSERT INTO course_members (course_id, email, full_name, role) VALUES (?, 'teacher@hse.ru', 'Преподаватель', 'teacher')", (cid,))

    staff = []
    for i in range(seniors):
        staff.append({"id": x("INSERT INTO course_members (course_id, email, full_name, role) VALUES (?, ?, ?, 'senior_assistant')",
                              (cid, f"senior{i + 1}@hse.ru", f"Старший {i + 1}" if seniors > 1 else "Старший")), "role": "senior"})
    for i in range(assistants):
        staff.append({"id": x("INSERT INTO course_members (course_id, email, full_name, role) VALUES (?, ?, ?, 'assistant')",
                              (cid, f"a{i + 1}@hse.ru", f"Ассистент {i + 1}")), "role": "assistant"})
    for n, s in enumerate(staff):
        s["name"] = conn.execute("SELECT full_name FROM course_members WHERE id = ?", (s["id"],)).fetchone()[0]
        s["index"] = n

    sizes = _group_sizes(students, groups, spread, rng)
    group_rows = []
    student_group = {}
    k = 0
    for g, size in enumerate(sizes):
        name = f"Группа {g + 1}"
        gid = x("INSERT INTO course_groups (course_id, name) VALUES (?, ?)", (cid, name))
        group_rows.append({"id": gid, "name": name, "size": size})
        for _ in range(size):
            k += 1
            sid = x("INSERT INTO course_members (course_id, email, full_name, role, group_id) VALUES (?, ?, ?, 'student', ?)",
                    (cid, f"s{k}@edu.hse.ru", f"Студент {k}", gid))
            student_group[sid] = g

    assistants_only = [s["id"] for s in staff if s["role"] == "assistant"]
    senior_ids = [s["id"] for s in staff if s["role"] == "senior"]
    limit_list = _limits(limits, assistants_only, senior_ids, hws, rng)

    start = datetime(2026, 9, 1, tzinfo=timezone.utc)
    hw_ids = []
    for hw in range(hws):
        due = start + timedelta(days=7 * (hw + 1))
        aid = x("""INSERT INTO assignments (course_id, type, title, submission_deadline, review_deadline, grading_format,
                                            status, created_by) VALUES (?, 'hw', ?, ?, ?, 'overall', 'published', ?)""",
                (cid, f"ДЗ {hw + 1}", db.fmt_ts(due), db.fmt_ts(due + timedelta(days=7)), teacher))
        hw_ids.append(aid)
        for lim in limit_list:
            if lim["hw"] == hw and lim["member"]:
                x("INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (?, ?, ?)",
                  (aid, lim["member"], lim["limit"]))
        # работы приходят в случайном порядке. Алгоритм идёт по ним в порядке сдачи и после каждой
        # обновляет нагрузку и историю в памяти, поэтому один вызов на всё ДЗ даёт то же, что вызов
        # на каждую сдачу (так работает форма), — а считается в десятки раз быстрее.
        who = [sid for sid in student_group if rng.random() < participation]
        rng.shuffle(who)
        for n, sid in enumerate(who):
            x("INSERT INTO submissions (assignment_id, student_id, status, submitted_at) VALUES (?, ?, 'submitted', ?)",
              (aid, sid, db.fmt_ts(due - timedelta(days=3) + timedelta(minutes=n))))
        distribute_assignment(aid, conn=conn, rng=rng)

    rows = conn.execute("""SELECT s.student_id, r.reviewer_id, s.assignment_id FROM reviews r
                           JOIN submissions s ON s.id = r.submission_id WHERE r.kind = 'primary'""").fetchall()
    unassigned = conn.execute("SELECT COUNT(*) FROM submissions WHERE status = 'submitted'").fetchone()[0]
    submitted = conn.execute("SELECT COUNT(*) FROM submissions").fetchone()[0]
    limit_rows = conn.execute("SELECT assignment_id, member_id, max_submissions FROM assistant_limits").fetchall()
    conn.close()

    staff_index = {s["id"]: s["index"] for s in staff}
    hw_index = {aid: i for i, aid in enumerate(hw_ids)}
    pairs = [(sid, staff_index[rid], hw_index[aid]) for sid, rid, aid in rows]

    # ---- наш алгоритм
    per_student = {}
    matrix = [[0] * groups for _ in staff]
    per_hw = [[0] * hws for _ in staff]
    seen_students = [set() for _ in staff]
    for sid, r, hw in pairs:
        per_student.setdefault(sid, Counter())[r] += 1
        matrix[r][student_group[sid]] += 1
        per_hw[r][hw] += 1
        seen_students[r].add(sid)
    algo = _student_metrics(per_student)

    # ---- для сравнения: ассистент закреплён за группой (группы раздаются ассистентам по кругу, старший не проверяет)
    fixed_matrix = [[0] * groups for _ in staff]
    fixed_per_student = {}
    assistant_slots = [s["index"] for s in staff if s["role"] == "assistant"] or [s["index"] for s in staff]
    owner = {g: assistant_slots[g % len(assistant_slots)] for g in range(groups)}
    for sid, _, hw in pairs:
        r = owner[student_group[sid]]
        fixed_per_student.setdefault(sid, Counter())[r] += 1
        fixed_matrix[r][student_group[sid]] += 1
    fixed = _student_metrics(fixed_per_student)
    fixed_seen = [sum(1 for sid in student_group if owner[student_group[sid]] == s["index"]) for s in staff]

    violations = 0
    for aid, mid, cap in limit_rows:
        if per_hw[staff_index[mid]][hw_index[aid]] > cap:
            violations += 1

    group_share = [g["size"] / students for g in group_rows]
    return {
        "params": {"students": students, "assistants": assistants, "seniors": seniors, "groups": groups, "hws": hws,
                   "spread": spread, "limits": limits, "seed": int(seed), "participation": participation},
        "totals": {"submitted": submitted, "assigned": len(pairs), "unassigned": unassigned,
                   "limit_violations": violations},
        "groups": [{"name": g["name"], "size": g["size"], "share": round(group_share[i], 4)} for i, g in enumerate(group_rows)],
        "staff": [{"name": s["name"], "role": s["role"],
                   "total": sum(per_hw[s["index"]]), "per_hw": per_hw[s["index"]],
                   "students_seen": len(seen_students[s["index"]]),
                   "fixed_total": sum(fixed_matrix[s["index"]]), "fixed_students_seen": fixed_seen[s["index"]]}
                  for s in staff],
        "limits": [{"hw": l["hw"] + 1, "member": next(s["name"] for s in staff if s["id"] == l["member"]),
                    "limit": l["limit"], "why": l["why"]} for l in limit_list],
        "algo": {**algo, "matrix": matrix, "max_group_share": _max_group_share(matrix)},
        "fixed": {**fixed, "matrix": fixed_matrix, "max_group_share": _max_group_share(fixed_matrix)},
    }


def _student_metrics(per_student):
    distinct = [len(c) for c in per_student.values()]
    top = [max(c.values()) for c in per_student.values()]
    works = [sum(c.values()) for c in per_student.values()]
    top_share = [t / w for t, w in zip(top, works) if w]
    return {
        "students": len(per_student),
        "distinct_hist": dict(sorted(Counter(distinct).items())),
        "top_hist": dict(sorted(Counter(top).items())),
        "distinct_avg": round(statistics.mean(distinct), 2) if distinct else 0,
        "distinct_min": min(distinct) if distinct else 0,
        "top_max": max(top) if top else 0,
        "top_avg": round(statistics.mean(top), 2) if top else 0,
        "top_share_avg": round(statistics.mean(top_share), 3) if top_share else 0,
    }


def _max_group_share(matrix):
    """Для каждого проверяющего: доля работ из «самой частой» у него группы."""
    out = []
    for row in matrix:
        total = sum(row)
        out.append(round(max(row) / total, 3) if total else 0)
    return out
