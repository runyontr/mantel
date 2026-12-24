import os
import socket
import tempfile
from pathlib import Path

import pytest

_tmpdir = tempfile.mkdtemp(prefix="famcal-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_tmpdir) / 'test.db'}"
os.environ["SECRET_KEY"] = "aTFRcm1Bd0hRR0RfUHhZS2dJTFVKZDZ6X1dRdG5NNTA="
os.environ["APP_VERSION"] = "test"
# Tests drive sync explicitly; the background loops would race their assertions.
os.environ["SYNC_ENABLED"] = "false"
# Never let a test run reach out to GitHub from the startup update check.
os.environ["UPDATE_CHECK_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


@pytest.fixture
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def db():
    with SessionLocal() as session:
        yield session


@pytest.fixture
def web(monkeypatch):
    """A fake web for recipe links: every host resolves to a public address except *.lan."""
    from fake_web import Web

    from app.services import recipes as recipe_service

    web = Web()
    real_ingest = recipe_service.ingest

    def getaddrinfo(host, port, *args, **kwargs):
        address = "192.168.1.1" if host.endswith(".lan") else "93.184.215.14"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port))]

    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(recipe_service, "ingest", lambda rid: real_ingest(rid, web.transport))
    return web


@pytest.fixture
def local_calendar(client):
    """The 'Family' calendar created on first run."""
    return client.get("/api/calendars").json()[0]
