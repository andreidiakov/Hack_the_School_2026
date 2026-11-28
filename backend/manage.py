"""Служебные команды.

  python manage.py reset              — удалить базу и файлы, создать заново с демо-данными
  python manage.py reset --empty      — то же, но без демо-данных
  python manage.py grant-teacher EMAIL — разрешить аккаунту создавать курсы
  python manage.py distribute         — разово распределить работы с прошедшим дедлайном
"""
import argparse
import os
import shutil
import sys

os.environ.setdefault("SCHEDULER", "0")

from app import create_app, db  # noqa: E402
from app.services.distribution import tick  # noqa: E402


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("reset")
    r.add_argument("--empty", action="store_true")
    gt = sub.add_parser("grant-teacher")
    gt.add_argument("email")
    sub.add_parser("distribute")
    args = p.parse_args()

    if args.cmd == "reset":
        base = os.path.dirname(os.path.abspath(__file__))
        data_dir = os.environ.get("DATA_DIR", os.path.join(base, "data"))
        for name in ("app.db", "app.db-wal", "app.db-shm"):
            path = os.path.join(data_dir, name)
            if os.path.exists(path):
                os.remove(path)
        shutil.rmtree(os.path.join(data_dir, "uploads"), ignore_errors=True)
        if args.empty:
            os.environ["SEED_DEMO"] = "0"
        create_app()
        print("База создана заново" + ("" if args.empty else " с демо-данными"))
        return

    app = create_app()
    conn = db.connect(app.config["DATABASE"])
    try:
        if args.cmd == "grant-teacher":
            cur = conn.execute("UPDATE users SET can_create_courses = 1 WHERE email = ?", (args.email.strip().lower(),))
            conn.commit()
            if not cur.rowcount:
                sys.exit("Аккаунт не найден — сначала зарегистрируйтесь")
            print("Готово: аккаунт может создавать курсы")
        elif args.cmd == "distribute":
            n = tick(conn)
            conn.commit()
            print(f"Распределено работ: {n}")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
