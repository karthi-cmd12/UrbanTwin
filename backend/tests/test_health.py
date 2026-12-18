from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.api.routes import health
from app.main import app


def test_health_reports_database_connectivity(monkeypatch) -> None:
    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def execute(self, statement):
            return 1

    monkeypatch.setattr(health.engine, "connect", lambda: Connection())
    response = TestClient(app).get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_health_reports_database_unavailable(monkeypatch) -> None:
    def failed_connection():
        raise OperationalError("SELECT 1", {}, Exception("offline"))

    monkeypatch.setattr(health.engine, "connect", failed_connection)
    response = TestClient(app).get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "degraded", "database": "unavailable"}
