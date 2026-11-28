import logging
import os
import secrets
import threading
import time

from flask import Flask, send_from_directory

from . import db, errors

log = logging.getLogger("hh")


def _load_secret(data_dir):
    path = os.path.join(data_dir, "secret.key")
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(secrets.token_hex(32))
    with open(path) as f:
        return f.read().strip()


def _start_scheduler(app):
    interval = app.config["SCHEDULER_INTERVAL"]

    def loop():
        from .services.distribution import tick
        while True:
            time.sleep(interval)
            try:
                conn = db.connect(app.config["DATABASE"])
                try:
                    n = tick(conn)
                    conn.commit()
                    if n:
                        log.info("distributed %s submissions", n)
                finally:
                    conn.close()
            except Exception:  # планировщик не должен падать
                log.exception("scheduler tick failed")

    threading.Thread(target=loop, name="distribution-scheduler", daemon=True).start()


def _no_users(path):
    conn = db.connect(path)
    try:
        return conn.execute("SELECT count(*) FROM users").fetchone()[0] == 0
    finally:
        conn.close()


def create_app(test_config=None):
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    app = Flask(__name__, static_folder="static", static_url_path="/static")
    data_dir = os.environ.get("DATA_DIR", os.path.join(base, "data"))
    app.config.update(
        DATA_DIR=data_dir,
        DATABASE=os.path.join(data_dir, "app.db"),
        UPLOAD_DIR=os.path.join(data_dir, "uploads"),
        MAX_CONTENT_LENGTH=50 * 1024 * 1024,
        SCHEDULER=os.environ.get("SCHEDULER", "1") == "1",
        SCHEDULER_INTERVAL=int(os.environ.get("SCHEDULER_INTERVAL", "30")),
        SEED_DEMO=os.environ.get("SEED_DEMO", "1") == "1",
        TESTING=False,
        JSON_AS_ASCII=False,
    )
    if test_config:
        app.config.update(test_config)
    app.json.ensure_ascii = False
    os.makedirs(app.config["DATA_DIR"], exist_ok=True)
    os.makedirs(app.config["UPLOAD_DIR"], exist_ok=True)
    app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY") or app.config.get("SECRET_KEY") or _load_secret(data_dir)

    created = db.init_db(app.config["DATABASE"])
    if app.config["SEED_DEMO"] and (created or _no_users(app.config["DATABASE"])):
        # демо-данные создаются и тогда, когда прошлый запуск оборвался посреди заполнения
        from .seed import seed_demo
        seed_demo(app)

    app.teardown_appcontext(db.close_db)
    errors.register(app)

    from .api import bp
    app.register_blueprint(bp)

    @app.get("/")
    def index():
        return send_from_directory(app.static_folder, "index.html")

    if app.config["SCHEDULER"] and not app.config["TESTING"]:
        _start_scheduler(app)
    return app
