from flask import g

from ..auth import login_required
from ..db import q1
from ..errors import ApiError
from ..services.simulation import run_simulation
from . import body, bp


@bp.post("/simulation/distribution")
@login_required
def simulate_distribution():
    """Симуляция распределения на модельном курсе. Рабочую базу не трогает."""
    allowed = q1(
        """SELECT 1 FROM course_members WHERE user_id = ? AND is_active = 1
           AND role = 'teacher' LIMIT 1""", (g.user["id"],))
    if not allowed:
        raise ApiError(403, "Симуляция доступна только преподавателям")
    d = body() or {}
    keys = ("students", "assistants", "seniors", "groups", "hws", "spread", "limits", "seed", "participation", "dropouts")
    try:
        return run_simulation(**{k: d[k] for k in keys if k in d})
    except (TypeError, ValueError, AttributeError):
        raise ApiError(400, "Проверьте параметры симуляции")
