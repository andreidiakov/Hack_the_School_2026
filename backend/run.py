"""Запуск: python run.py  →  http://127.0.0.1:8000"""
import logging
import os

from app import create_app

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
app = create_app()

if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))
    print(f"\n  Hooves and horns: http://{host}:{port}\n  Демо-вход: teacher@hse.ru / demo12345\n")
    app.run(host=host, port=port, debug=False, threaded=True)
