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

# «Как в жизни»: старший берёт по 5 работ на ДЗ; кто-то пропускает отдельные ДЗ (0), у кого-то лимит 12.
# Пары (ассистент, ДЗ), которых нет на модельном курсе, отбрасываются.
REALISTIC = [(3, 1, 0), (3, 7, 0), (6, 7, 0),
             (5, 1, 12), (7, 1, 12), (4, 4, 12), (6, 4, 12), (2, 9, 12), (7, 9, 12), (5, 10, 12), (8, 10, 12)]
SENIOR_LIMIT = 5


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


def staff_names(assistants, seniors):
    """Имена проверяющих модельного курса: (полное, короткое, роль). Старшие идут первыми."""
    out = []
    for i in range(seniors):
        out.append(("Старший" if seniors == 1 else f"Старший {i + 1}", "С" if seniors == 1 else f"С{i + 1}", "senior"))
    for i in range(assistants):
        out.append((f"Ассистент {i + 1}", f"А{i + 1}", "assistant"))
    return out


def preset_limits(scenario, assistants, seniors, hws):
    """Лимиты сценария: [{"hw": 1.., "member": полное имя, "limit": n}]."""
    if scenario != "realistic":
        return []
    out = []
    for name, _, role in staff_names(assistants, seniors):
        if role == "senior":
            out += [{"hw": h, "member": name, "limit": SENIOR_LIMIT} for h in range(1, hws + 1)]
    out += [{"hw": h, "member": f"Ассистент {a}", "limit": n} for a, h, n in REALISTIC if a <= assistants and h <= hws]
    return out


def auto_dropouts(assistants, hws):
    """Двое выбывают на 3 ДЗ в разное время: ассистент 2 в первой четверти семестра, ассистент 6 — в последней."""
    if assistants < 2 or hws < 4:
        return []
    span = min(3, max(1, hws // 4))
    first, second = 2, (6 if assistants >= 6 else assistants)
    if second == first:
        return []
    out = []
    for who, start in ((first, max(1, round(hws * 0.25))), (second, max(1, round(hws * 0.75)))):
        end = min(hws, start + span - 1)
        out.append({"member": f"Ассистент {who}", "from": end - span + 1, "to": end})
    return out


def _clean_limits(raw, names, hws):
    out = {}
    for item in raw or []:
        member, hw, limit = item.get("member"), int(item.get("hw", 0)), item.get("limit")
        if member not in names or not 1 <= hw <= hws or limit in (None, ""):
            continue
        out[(member, hw)] = _clamp(int(limit), 0, 1000)
    return out


def _clean_dropouts(raw, names, hws):
    out = []
    for item in raw or []:
        member = item.get("member")
        lo, hi = int(item.get("from", 0)), int(item.get("to", 0))
        lo, hi = _clamp(min(lo, hi), 1, hws), _clamp(max(lo, hi), 1, hws)
        if member in names:
            out.append({"member": member, "from": lo, "to": hi})
    return out


def run_simulation(students=200, assistants=8, seniors=1, groups=8, hws=12, spread=5, limits="realistic",
                   seed=42, participation=1.0, dropouts=None):
    """limits — "realistic", "none" или список {"hw", "member", "limit"}; dropouts — "auto" или список
    {"member", "from", "to"}: проверяющий не проверяет эти ДЗ совсем."""
    students = _clamp(int(students), 10, 1000)
    assistants = _clamp(int(assistants), 1, 30)
    seniors = _clamp(int(seniors), 0, 5)
    groups = _clamp(int(groups), 1, 30)
    hws = _clamp(int(hws), 1, 30)
    spread = _clamp(int(spread), 0, 30)
    participation = _clamp(float(participation), 0.1, 1.0)
    names = staff_names(assistants, seniors)
    full_names = {n for n, _, _ in names}
    if isinstance(limits, list):
        limit_map = _clean_limits(limits, full_names, hws)
        scenario = "custom"
    else:
        scenario = limits if limits in LIMIT_SCENARIOS else "realistic"
        limit_map = _clean_limits(preset_limits(scenario, assistants, seniors, hws), full_names, hws)
    auto = auto_dropouts(assistants, hws)
    drops = auto if dropouts == "auto" else _clean_dropouts(dropouts if isinstance(dropouts, list) else [], full_names, hws)
    effective = dict(limit_map)
    for d in drops:
        for h in range(d["from"], d["to"] + 1):
            effective[(d["member"], h)] = 0
    rng = random.Random(int(seed))

    conn = db.connect(":memory:")
    with open(db.SCHEMA_PATH, encoding="utf8") as f:
        conn.executescript(f.read())
    x = lambda sql, args=(): conn.execute(sql, args).lastrowid  # noqa: E731

    uid = x("INSERT INTO users (email, full_name, password_hash) VALUES ('sim@hse.ru', 'Симуляция', '-')")
    cid = x("INSERT INTO courses (title, academic_year, module, created_by) VALUES ('Симуляция', '2026/2027', 2, ?)", (uid,))
    teacher = x("INSERT INTO course_members (course_id, email, full_name, role) VALUES (?, 'teacher@hse.ru', 'Преподаватель', 'teacher')", (cid,))

    staff = []
    for n, (name, short, role) in enumerate(names):
        mid = x("INSERT INTO course_members (course_id, email, full_name, role) VALUES (?, ?, ?, ?)",
                (cid, f"staff{n + 1}@hse.ru", name, "senior_assistant" if role == "senior" else "assistant"))
        staff.append({"id": mid, "name": name, "short": short, "role": role, "index": n})
    by_name = {s["name"]: s for s in staff}

    sizes = _group_sizes(students, groups, spread, rng)
    group_rows = []
    student_group = {}
    student_name = {}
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
            student_name[sid] = f"Студент {k}"

    start = datetime(2026, 9, 1, tzinfo=timezone.utc)
    hw_ids = []
    for hw in range(hws):
        due = start + timedelta(days=7 * (hw + 1))
        aid = x("""INSERT INTO assignments (course_id, type, title, submission_deadline, review_deadline, grading_format,
                                            status, created_by) VALUES (?, 'hw', ?, ?, ?, 'overall', 'published', ?)""",
                (cid, f"ДЗ {hw + 1}", db.fmt_ts(due), db.fmt_ts(due + timedelta(days=7)), teacher))
        hw_ids.append(aid)
        for (member, h), cap in effective.items():
            if h == hw + 1:
                x("INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (?, ?, ?)",
                  (aid, by_name[member]["id"], cap))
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
                           JOIN submissions s ON s.id = r.submission_id WHERE r.kind = 'primary'
                           ORDER BY s.assignment_id, s.submitted_at, s.id""").fetchall()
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

    # ---- для сравнения: ассистент закреплён за группой (группы раздаются ассистентам по кругу, старший своих групп
    # не ведёт). Что не влезло в лимит или пришлось на выбывшего, преподаватель раздаёт руками: тому, у кого на этом
    # ДЗ меньше всего работ и есть место; старшему — в последнюю очередь.
    cap = {(by_name[m]["index"], h - 1): v for (m, h), v in effective.items()}
    assistant_slots = [s["index"] for s in staff if s["role"] == "assistant"] or [s["index"] for s in staff]
    owner = {g: assistant_slots[g % len(assistant_slots)] for g in range(groups)}
    fixed_pick = {}
    manual = 0
    load = {}
    for sid, _, hw in pairs:
        r = owner[student_group[sid]]
        if load.get((r, hw), 0) >= cap.get((r, hw), 10 ** 9):
            free = [s["index"] for s in staff if load.get((s["index"], hw), 0) < cap.get((s["index"], hw), 10 ** 9)]
            if free:
                r = min(free, key=lambda i: (staff[i]["role"] == "senior", load.get((i, hw), 0), i))
                manual += 1
        load[(r, hw)] = load.get((r, hw), 0) + 1
        fixed_pick[(sid, hw)] = r
    fixed_matrix = [[0] * groups for _ in staff]
    fixed_per_student = {}
    fixed_seen = [set() for _ in staff]
    for (sid, hw), r in fixed_pick.items():
        fixed_per_student.setdefault(sid, Counter())[r] += 1
        fixed_matrix[r][student_group[sid]] += 1
        fixed_seen[r].add(sid)
    fixed = _student_metrics(fixed_per_student)

    # ---- три студента для примера: из групп тех, кто пропускает ДЗ или выбывает (одни и те же при любых выбывших)
    owner_of = {}
    for g in range(groups):
        owner_of.setdefault(owner[g], g)
    wanted = []
    for name in [m for (m, _), v in sorted(limit_map.items(), key=lambda kv: kv[0][1]) if v == 0] + [d["member"] for d in auto]:
        g = owner_of.get(by_name[name]["index"]) if name in by_name else None
        if g is not None and g not in wanted:
            wanted.append(g)
    wanted += [g for g in range(groups) if g not in wanted]
    algo_pick = {(sid, hw): r for sid, r, hw in pairs}
    samples = []
    for g in wanted[:3]:
        sid = next(s for s in student_group if student_group[s] == g)
        fx = [fixed_pick.get((sid, h)) for h in range(hws)]
        al = [algo_pick.get((sid, h)) for h in range(hws)]
        samples.append({
            "name": student_name[sid], "group": g + 1,
            "fixed": [None if r is None else {"who": staff[r]["short"], "sub": r != owner[g]} for r in fx],
            "algo": [None if r is None else staff[r]["short"] for r in al],
            "fixed_distinct": len({r for r in fx if r is not None}), "algo_distinct": len({r for r in al if r is not None}),
        })

    violations = 0
    for aid, mid, cap in limit_rows:
        if per_hw[staff_index[mid]][hw_index[aid]] > cap:
            violations += 1

    group_share = [g["size"] / students for g in group_rows]
    return {
        "params": {"students": students, "assistants": assistants, "seniors": seniors, "groups": groups, "hws": hws,
                   "spread": spread, "limits": scenario, "seed": int(seed), "participation": participation},
        "totals": {"submitted": submitted, "assigned": len(pairs), "unassigned": unassigned,
                   "limit_violations": violations},
        "groups": [{"name": g["name"], "size": g["size"], "share": round(group_share[i], 4)} for i, g in enumerate(group_rows)],
        "staff": [{"name": s["name"], "short": s["short"], "role": s["role"],
                   "total": sum(per_hw[s["index"]]), "per_hw": per_hw[s["index"]],
                   "students_seen": len(seen_students[s["index"]]),
                   "fixed_total": sum(fixed_matrix[s["index"]]), "fixed_students_seen": len(fixed_seen[s["index"]])}
                  for s in staff],
        "limits": [{"hw": h, "member": m, "short": by_name[m]["short"], "limit": v}
                   for (m, h), v in sorted(limit_map.items(), key=lambda kv: (by_name[kv[0][0]]["index"], kv[0][1]))],
        "dropouts": [{**d, "short": by_name[d["member"]]["short"]} for d in drops],
        "auto_dropouts": [{**d, "short": by_name[d["member"]]["short"]} for d in auto],
        "samples": samples,
        "algo": {**algo, "matrix": matrix, "max_group_share": _max_group_share(matrix)},
        "fixed": {**fixed, "matrix": fixed_matrix, "max_group_share": _max_group_share(fixed_matrix), "manual": manual},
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
