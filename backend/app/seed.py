"""Демо-данные для прототипа: два курса, роли, задания, сдачи, проверки, перепроверки.

Все демо-аккаунты имеют пароль demo12345.
"""
import json
import random
import secrets
from datetime import datetime, timedelta, timezone
from itertools import product

from . import db
from .auth import hash_password
from .services.distribution import distribute_assignment
from .services.storage import save_bytes

PASSWORD = "demo12345"

STAFF = [
    ("teacher@hse.ru", "Иванова Анна Сергеевна", True),
    ("teacher2@hse.ru", "Волков Дмитрий Андреевич", True),
    ("senior@hse.ru", "Смирнов Сергей Олегович", False),
    ("assistant1@hse.ru", "Петров Павел Игоревич", False),
    ("assistant2@hse.ru", "Кузнецова Елена Викторовна", False),
    ("assistant3@hse.ru", "Орлов Олег Максимович", False),
]

STUDENTS = {
    "2402": ["Алексеев Артём", "Белова Дарья", "Гусев Илья", "Ершова Мария", "Зайцев Никита", "Комарова Алина"],
    "2405": ["Лебедев Матвей", "Морозова Софья", "Новиков Кирилл", "Орлова Полина", "Павлов Егор", "Романова Ева"],
    "2401": ["Соколов Тимур", "Тихонова Вера", "Уваров Глеб", "Фролова Ксения", "Чернов Марк", "Шилова Анна"],
}

DEMO_GROUPS = tuple(str(number) for number in range(2401, 2409))
DEMO_GROUP_SIZE = 25

DEMO_SURNAMES = (
    "Абрамов", "Андреев", "Баранов", "Белов", "Борисов", "Васильев", "Воронов", "Григорьев",
    "Давыдов", "Денисов", "Егоров", "Захаров", "Ильин", "Киселёв", "Козлов", "Крылов",
    "Лазарев", "Макаров", "Мельников", "Михайлов", "Никитин", "Попов", "Рыбаков", "Семёнов",
    "Соловьёв", "Фёдоров", "Яковлев",
)
DEMO_NAMES = (
    ("Александр", "Андрей", "Антон", "Владислав", "Даниил", "Иван", "Кирилл", "Максим",
     "Михаил", "Николай", "Павел", "Роман"),
    ("Александра", "Анастасия", "Валерия", "Виктория", "Дарья", "Екатерина", "Елизавета",
     "Кира", "Мария", "Полина", "Софья", "Юлия"),
)

LATIN = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
                 ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t",
                  "u", "f", "h", "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya"]))


LOGIC_FORMALIZATION = (
    "0.5 — Формализация\n"
    "−0.25 — не записана область определения\n"
    "−0.25 — нет или некорректное использование кванторов\n"
    "−0.25 — за каждую ошибку в записи исходных посылок\n"
    "−0.25 — вывод никак не отделён от посылок\n"
    "0.5 — Доказательство\n"
    "−0.25 — нет записи вывода прямым текстом (верный или неверный)\n")
LOGIC_NOTE = ("Примечание: штрафы бьют только внутри своего блока — за формализацию по 0.5 за формализацию, "
              "за доказательство по 0.5 за доказательство. В минус уходить нельзя.")

# (название, баллы, критерии, правильные решения)
LOGIC_TASKS = [
    ("№121д", 2,
     "Проверяем только у тех, кто в прошлый раз решал через треугольник, коэффициенты или другой необоснованный, "
     "но верный способ. Результат с новым комментарием пишем в №117 ДЗ 2.\n"
     "0 — сделано не через преобразования\n"
     "0 — ответ не является полиномом Жегалкина (есть что-то кроме ⊕, ∧, 1)\n"
     "+0.5 — внутренняя импликация\n"
     "+0.5 — внешняя импликация\n"
     "2 — верные преобразования и полином",
     "Ответ: xy ⊕ xz ⊕ xyz"),
    ("№162", 2,
     "+0.5 — правильно записано исходное утверждение\n"
     "+0.5 — показано, что утверждение не тождественно истинно (хорошее объяснение словами принимается)\n"
     "+0.5 — записано обратное утверждение\n"
     "+0.5 — доказана истинность обратного утверждения: только словесная формулировка — 0, "
     "есть указание, что в обеих частях один и тот же человек, — 0.25\n"
     "−0.5 — некорректное оформление предикатов",
     "Ответ: прямое — неверное, обратное — верное"),
    ("№164п", 1,
     LOGIC_FORMALIZATION +
     "−0.25 — «противоречия нет, значит верно» без указания контрпримера\n"
     "−0.25 — контрпример указан, но не показано, что он контрпример\n"
     "−0.25 — кванторы пропадают без явного перехода к конкретному объекту\n"
     "−0.5 — доказательство полностью словами, без отсылок на формализацию\n" + LOGIC_NOTE,
     "Ответ: вывод неверен"),
    ("№164у", 1,
     LOGIC_FORMALIZATION +
     "−0.25 — кванторы пропадают без явного перехода к конкретному объекту\n"
     "−0.5 — доказательство полностью словами, без отсылок на формализацию\n" + LOGIC_NOTE,
     "Ответ: вывод верен"),
    ("№170а", 2,
     "2 — верное решение\n"
     "−0.5 — не высказывание и не предикат, а набор слов («B — углы равны», не сказано, какие)\n"
     "−0.5 — не указана область определения\n"
     "−0.5 — неверный квантор\n"
     "−0.5 — не проверена или совсем не обоснована истинность\n"
     "0 — записано не как предикаты\n"
     "−1 — некорректное использование предикатов, решение в логике высказываний"),
    ("№180д", 2,
     "макс 0.5 — доказано, что A не сильнее B или что B не сильнее A, но итоговый ответ неверен\n"
     "+1 — доказано, что A не сильнее B\n"
     "−0.5 — неформальное доказательство рассуждениями\n"
     "+1 — доказано, что B не сильнее A\n"
     "−0.5 — неформальное доказательство рассуждениями\n"
     "0 — решение ограничивается фразой «сравнить нельзя, так как не знаем P(x, y)»\n"
     "0 — решение ограничивается фразой «это разные утверждения, сравнить нельзя»\n"
     "0 — решение на одном конкретном предикате с выводом, что A или B сильнее\n"
     "0 — решение основано на том, что «есть один универсальный x, который везде подойдёт»",
     "Ответ: никакое из утверждений не сильнее другого"),
]


def translit(name):
    return "".join(LATIN.get(ch, ch) for ch in name.lower())


def fill_demo_roster(conn, course_id):
    """Дополняет список студентов демо-курса до 25 в каждой из восьми групп."""
    groups = {r["name"]: r["id"] for r in db.q(
        "SELECT id, name FROM course_groups WHERE course_id = ?", (course_id,), conn=conn)}
    if groups.keys() - set(DEMO_GROUPS):
        raise ValueError("В демо-курсе есть группы за пределами набора из восьми")

    members = db.q("""SELECT full_name, email, group_id, role, is_active
                      FROM course_members WHERE course_id = ?""", (course_id,), conn=conn)
    counts = dict.fromkeys(groups.values(), 0)
    for member in members:
        if member["role"] == "student" and member["is_active"]:
            group_id = member["group_id"]
            if group_id not in counts or counts[group_id] >= DEMO_GROUP_SIZE:
                raise ValueError("Текущий состав демо-курса нельзя дополнить до 25 студентов на группу")
            counts[group_id] += 1

    used_names = {member["full_name"] for member in members}
    used_emails = {member["email"] for member in members}
    used_emails.update(row["email"] for row in db.q(
        "SELECT email FROM users WHERE email LIKE 'demo.dm.%@edu.hse.ru'", conn=conn))
    names = list(product(DEMO_SURNAMES, DEMO_NAMES[0]))
    names.extend(product((surname + "а" for surname in DEMO_SURNAMES), DEMO_NAMES[1]))
    random.Random(42).shuffle(names)

    def available_students():
        for i, (surname, given_name) in enumerate(names, 1):
            full_name = f"{surname} {given_name}"
            email = f"demo.dm.{i:03}@edu.hse.ru"
            if full_name not in used_names and email not in used_emails:
                yield email, full_name

    students = available_students()
    added = 0
    for name in DEMO_GROUPS:
        group_id = groups.get(name)
        if group_id is None:
            group_id = db.exe("INSERT INTO course_groups (course_id, name) VALUES (?, ?)",
                              (course_id, name), conn=conn)
        for _ in range(DEMO_GROUP_SIZE - counts.get(group_id, 0)):
            email, full_name = next(students)
            db.exe("""INSERT INTO course_members (course_id, group_id, email, full_name, role)
                      VALUES (?, ?, ?, ?, 'student')""",
                   (course_id, group_id, email, full_name), conn=conn)
            added += 1
    return added


def seed_demo(app):
    conn = db.connect(app.config["DATABASE"])
    try:
        _seed(conn, app.config["UPLOAD_DIR"])
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _seed(conn, upload_dir):
    rng = random.Random(42)
    now = datetime.now(timezone.utc)
    ts = lambda **kw: db.fmt_ts(now + timedelta(**kw))  # noqa: E731
    x = lambda sql, args=(): db.exe(sql, args, conn=conn)  # noqa: E731
    pw = hash_password(PASSWORD)

    users = {}
    for email, name, creator in STAFF:
        users[email] = x("INSERT INTO users (email, full_name, password_hash, can_create_courses) VALUES (?, ?, ?, ?)",
                         (email, name, pw, int(creator)))
    x("UPDATE users SET telegram = '@petrov_ta', vk = 'vk.com/petrov_ta' WHERE email = 'assistant1@hse.ru'")
    x("UPDATE users SET telegram = '@kuznetsova_ta' WHERE email = 'assistant2@hse.ru'")
    x("UPDATE users SET telegram = '@smirnov_senior', vk = 'vk.com/smirnov_dm' WHERE email = 'senior@hse.ru'")
    users["student1@edu.hse.ru"] = x(
        "INSERT INTO users (email, full_name, password_hash) VALUES (?, ?, ?)",
        ("student1@edu.hse.ru", "Алексеев Артём", pw))

    # ---------- курс 1: Дискретная математика ----------
    c1 = x("INSERT INTO courses (title, academic_year, module, created_by) VALUES (?, ?, ?, ?)",
           ("Дискретная математика", "2026/2027", 2, users["teacher@hse.ru"]))
    groups = {name: x("INSERT INTO course_groups (course_id, name) VALUES (?, ?)", (c1, name)) for name in STUDENTS}

    def member(course, email, name, role, group=None, **rights):
        return x("""INSERT INTO course_members (course_id, group_id, user_id, email, full_name, role,
                                                can_create_assignments, can_recheck)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                 (course, group, users.get(email), email, name, role,
                  int(rights.get("create", False)), int(rights.get("recheck", False))))

    m = {}
    m["teacher"] = member(c1, "teacher@hse.ru", "Иванова Анна Сергеевна", "teacher")
    m["teacher2"] = member(c1, "teacher2@hse.ru", "Волков Дмитрий Андреевич", "teacher")
    m["senior"] = member(c1, "senior@hse.ru", "Смирнов Сергей Олегович", "senior_assistant")
    m["a1"] = member(c1, "assistant1@hse.ru", "Петров Павел Игоревич", "assistant", recheck=True)
    m["a2"] = member(c1, "assistant2@hse.ru", "Кузнецова Елена Викторовна", "assistant")
    m["a3"] = member(c1, "assistant3@hse.ru", "Орлов Олег Максимович", "assistant", create=True)

    students = []
    n = 0
    for gname, names in STUDENTS.items():
        for name in names:
            n += 1
            email = "student1@edu.hse.ru" if n == 1 else f"{translit(name.split()[0])}.{n}@edu.hse.ru"
            students.append(member(c1, email, name, "student", groups[gname]))

    def assignment(course, type_, title, desc, sub_days, rev_days, fmt, criteria, status="published", questions=None):
        aid = x("""INSERT INTO assignments (course_id, type, title, description, submission_deadline, review_deadline,
                                            grading_format, max_score, status, created_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 10, ?, ?)""",
                (course, type_, title, desc, ts(days=sub_days), ts(days=rev_days), fmt, status, m["teacher"]))
        crit = []
        for pos, (t, pts, d, *sol) in enumerate(criteria, start=1):
            crit.append(x("INSERT INTO criteria (assignment_id, position, title, description, solution, max_points) "
                          "VALUES (?, ?, ?, ?, ?, ?)", (aid, pos, t, d, sol[0] if sol else None, pts)))
        form = x("INSERT INTO submission_forms (assignment_id, token, is_open) VALUES (?, ?, ?)",
                 (aid, secrets.token_urlsafe(9), int(status == "published")))
        qs = questions or [("file", "Файл с решением", None, True), ("text", "Комментарий для проверяющего", None, False)]
        qids = []
        for pos, (qt, text, opts, req) in enumerate(qs, start=1):
            qids.append(x("INSERT INTO form_questions (form_id, position, type, text, options, is_required) "
                          "VALUES (?, ?, ?, ?, ?, ?)",
                          (form, pos, qt, text, json.dumps(opts, ensure_ascii=False) if opts else None, int(req))))
        return aid, crit, qids

    def submit(aid, student, qids, when, comment=None):
        sid = x("INSERT INTO submissions (assignment_id, student_id, source, status, submitted_at) "
                "VALUES (?, ?, 'form', 'submitted', ?)", (aid, student, when))
        body = f"Решение. Работа №{sid}.\n\n1) ...\n2) ...\n3) ...\n".encode()
        save_bytes(body, "решение.txt", submission_id=sid, question_id=qids[0], conn=conn, upload_dir=upload_dir)
        if len(qids) > 1:
            x("INSERT INTO form_answers (submission_id, question_id, text_value) VALUES (?, ?, ?)",
              (sid, qids[1], comment))
        return sid

    # strictness: смещение оценки у разных ассистентов — чтобы статистика показала разницу
    bias = {m["a1"]: 0.0, m["a2"]: 1.6, m["a3"]: -0.6, m["senior"]: 0.0}
    speed = {m["a1"]: (12, 25), m["a2"]: (3, 7), m["a3"]: (14, 30), m["senior"]: (10, 20)}

    def grade(rid, reviewer, crit, maxes, finished_days_ago, done=True):
        items = []
        for cid, mx in zip(crit, maxes):
            base = mx * rng.uniform(0.55, 0.9) + bias.get(reviewer, 0) * mx / 10
            pts = round(max(0, min(mx, base)) * 2) / 2
            com = None if pts == mx else rng.choice(
                ["Не доказан переход в пункте 2", "Арифметическая ошибка", "Не хватает обоснования",
                 "Неполный перебор случаев", "Нет вывода в конце"])
            items.append((cid, pts, com))
        total = round(sum(p for _, p, _ in items), 2)
        lo, hi = speed.get(reviewer, (10, 20))
        finished = now - timedelta(days=finished_days_ago, minutes=rng.randint(0, 600))
        started = finished - timedelta(minutes=rng.uniform(lo, hi))
        for cid, pts, com in items:
            x("INSERT INTO review_item_scores (review_id, criterion_id, points, comment) VALUES (?, ?, ?, ?)",
              (rid, cid, pts, com))
        if done:
            x("UPDATE reviews SET status = 'done', score = ?, started_at = ?, finished_at = ?, comment = ? WHERE id = ?",
              (total, db.fmt_ts(started), db.fmt_ts(finished), rng.choice([None, "Хорошо, но см. замечания"]), rid))
        else:
            x("UPDATE reviews SET status = 'in_progress', score = ?, started_at = ? WHERE id = ?",
              (total, db.fmt_ts(started), rid))
        return total

    crit_spec = [("Решение задач 1–3", 4, "Верный ответ и ход решения"),
                 ("Доказательство в задаче 4", 4, "Строгость и полнота"),
                 ("Оформление", 2, "Читаемость, обозначения, вывод")]
    maxes = [c[1] for c in crit_spec]

    # ДЗ 1 — проверено целиком
    a1, crit1, q1 = assignment(c1, "hw", "ДЗ 1. Множества и отношения",
                               "Решите задачи 1–4 из листка. Задачу 4 нужно доказать строго.", -14, -7,
                               "by_criteria", crit_spec)
    save_bytes("Листок ДЗ 1\n\n1. ...\n2. ...\n3. ...\n4. Докажите, что ...\n".encode(), "ДЗ1_условие.txt",
               assignment_id=a1, conn=conn, upload_dir=upload_dir)
    for i, st in enumerate(students):
        submit(a1, st, q1, ts(days=-15, hours=-i), "Задача 4 — не уверен в последнем шаге" if i % 5 == 0 else None)
    distribute_assignment(a1, conn=conn, rng=random.Random(1))
    for r in db.q("SELECT r.id, r.reviewer_id, r.submission_id FROM reviews r JOIN submissions s ON s.id = r.submission_id "
                  "WHERE s.assignment_id = ?", (a1,), conn=conn):
        total = grade(r["id"], r["reviewer_id"], crit1, maxes, rng.uniform(7, 10))
        x("UPDATE submissions SET status = 'reviewed', final_score = ? WHERE id = ?", (total, r["submission_id"]))

    # ДЗ 2 — проверка идёт
    a2, crit2, q2 = assignment(c1, "hw", "ДЗ 2. Комбинаторика",
                               "Задачи на размещения, сочетания и формулу включений-исключений.", -1, 5,
                               "by_criteria", crit_spec)
    x("INSERT INTO assistant_limits (assignment_id, member_id, max_submissions) VALUES (?, ?, 4)", (a2, m["a3"]))
    for i, st in enumerate(students[:15]):
        submit(a2, st, q2, ts(days=-2, hours=-i))
    distribute_assignment(a2, conn=conn, rng=random.Random(2))
    rows = db.q("SELECT r.id, r.reviewer_id, r.submission_id FROM reviews r JOIN submissions s ON s.id = r.submission_id "
                "WHERE s.assignment_id = ? ORDER BY r.id", (a2,), conn=conn)
    for i, r in enumerate(rows):
        if i < 6:
            total = grade(r["id"], r["reviewer_id"], crit2, maxes, rng.uniform(0.1, 0.8))
            x("UPDATE submissions SET status = 'reviewed', final_score = ? WHERE id = ?", (total, r["submission_id"]))
        elif i < 8:
            grade(r["id"], r["reviewer_id"], crit2[:2], maxes[:2], 0, done=False)
            x("UPDATE submissions SET status = 'in_review' WHERE id = ?", (r["submission_id"],))
    before = [{"title": t, "max_points": p, "description": d} for t, p, d in crit_spec]
    x("UPDATE criteria SET description = ? WHERE assignment_id = ? AND position = 2",
      ("Строгость и полнота. Ссылка на теорему без доказательства — минус 1 балл", a2))
    after = [dict(b) for b in before]
    after[1]["description"] = "Строгость и полнота. Ссылка на теорему без доказательства — минус 1 балл"
    x("INSERT INTO criteria_changes (assignment_id, author_id, description, before, after, changed_at) "
      "VALUES (?, ?, ?, ?, ?, ?)",
      (a2, m["senior"], "изменены: «Доказательство в задаче 4»", json.dumps(before, ensure_ascii=False),
       json.dumps(after, ensure_ascii=False), ts(hours=-5)))
    for key in ("a1", "a2", "a3", "teacher"):
        uid = db.q1("SELECT user_id FROM course_members WHERE id = ?", (m[key],), conn=conn)["user_id"]
        x("INSERT INTO notifications (user_id, type, text, link, created_at) VALUES (?, 'criteria_updated', ?, ?, ?)",
          (uid, "Обновлены критерии «ДЗ 2. Комбинаторика»: изменены: «Доказательство в задаче 4»",
           f"#/c/{c1}/a/{a2}", ts(hours=-5)))

    # МКР 1 — сдача ещё идёт, общий балл
    a3, _, q3 = assignment(c1, "mini_test", "МКР 1. Графы", "Мини-контрольная: 3 задачи, 40 минут. Загрузите фото.",
                           6, 12, "overall", [],
                           questions=[("file", "Фото решения", None, True),
                                      ("choice", "Вариант", ["Вариант 1", "Вариант 2"], True)])
    for st in students[3:6]:
        sid = x("INSERT INTO submissions (assignment_id, student_id, source, status, submitted_at) "
                "VALUES (?, ?, 'form', 'submitted', ?)", (a3, st, ts(hours=-3)))
        save_bytes(b"photo placeholder", "mkr1.jpg", submission_id=sid, question_id=q3[0], conn=conn,
                   upload_dir=upload_dir)
        x("INSERT INTO form_answers (submission_id, question_id, choice_value) VALUES (?, ?, 'Вариант 1')",
          (sid, q3[1]))

    # ДЗ 3 — черновик: задачи с правильными решениями и критериями свободным текстом
    assignment(c1, "hw", "ДЗ 3. Логика и предикаты", "Задачи 121д, 162, 164п, 164у, 170а, 180д из задачника.", 13, 20,
               "by_criteria", LOGIC_TASKS, status="draft")

    # перепроверки по ДЗ 1: работы мягкого ассистента
    lenient = db.q("""SELECT r.id, r.submission_id, r.score FROM reviews r JOIN submissions s ON s.id = r.submission_id
                      WHERE s.assignment_id = ? AND r.reviewer_id = ? ORDER BY r.score DESC LIMIT 2""",
                   (a1, m["a2"]), conn=conn)
    for k, r in enumerate(lenient):
        r2 = x("INSERT INTO reviews (submission_id, reviewer_id, kind, status, assigned_by, assigned_at) "
               "VALUES (?, ?, 'recheck', 'assigned', ?, ?)", (r["submission_id"], m["a1"], m["senior"], ts(days=-6)))
        rc = x("INSERT INTO rechecks (submission_id, first_review_id, second_review_id, initiated_by, reason, created_at) "
               "VALUES (?, ?, ?, ?, 'stats', ?)", (r["submission_id"], r["id"], r2, m["senior"], ts(days=-6)))
        second = grade(r2, m["a1"], crit1, maxes, 5)
        if k == 0:  # первая утверждена
            x("UPDATE rechecks SET final_score = ?, approved_by = ?, approved_at = ? WHERE id = ?",
              (second, m["senior"], ts(days=-4), rc))
            x("INSERT INTO grade_changes (submission_id, old_score, new_score, reason, source, author_id, changed_at) "
              "VALUES (?, ?, ?, 'Перепроверка: пропущены ошибки в доказательстве', 'recheck', ?, ?)",
              (r["submission_id"], r["score"], second, m["senior"], ts(days=-4)))
            x("UPDATE submissions SET final_score = ?, status = 'reviewed' WHERE id = ?", (second, r["submission_id"]))
        else:  # вторая ждёт сравнения
            x("UPDATE submissions SET status = 'rechecking' WHERE id = ?", (r["submission_id"],))
    x("INSERT INTO hidden_comments (submission_id, author_id, text) VALUES (?, ?, ?)",
      (lenient[0]["submission_id"], m["a1"], "Решение задачи 4 почти дословно совпадает с работой из группы 2405"))

    # ---------- курс 2: Теория вероятностей (старший ассистент ДМ здесь студент) ----------
    c2 = x("INSERT INTO courses (title, academic_year, module, created_by) VALUES (?, ?, ?, ?)",
           ("Теория вероятностей", "2026/2027", 2, users["teacher@hse.ru"]))
    g2 = x("INSERT INTO course_groups (course_id, name) VALUES (?, '2301')", (c2,))
    member(c2, "teacher@hse.ru", "Иванова Анна Сергеевна", "teacher")
    member(c2, "assistant1@hse.ru", "Петров Павел Игоревич", "senior_assistant")
    member(c2, "senior@hse.ru", "Смирнов Сергей Олегович", "student", g2)
    for i, name in enumerate(["Яковлев Роман", "Фомина Лиза", "Исаев Артур"], start=100):
        member(c2, f"{translit(name.split()[0])}.{i}@edu.hse.ru", name, "student", g2)
    assignment(c2, "hw", "ДЗ 1. Классическая вероятность", "Задачи 1–5 из листка.", 4, 10, "by_criteria",
               [("Задачи 1–5", 8, None), ("Оформление", 2, None)])
    fill_demo_roster(conn, c1)
