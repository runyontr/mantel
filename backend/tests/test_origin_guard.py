"""Browser writes are accepted only from the app's own pages; other callers keep working.

The test app's address is PUBLIC_BASE_URL's default, http://localhost:8080.
"""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import origin_guard
from app.config import Settings

OWN = "http://localhost:8080"
OTHER = "https://example.com"


def _make_list(client, headers=None):
    return client.post("/api/lists", json={"name": "Groceries"}, headers=headers or {})


# --- what has to keep working ------------------------------------------------------------


def test_the_apps_own_pages_can_write(client):
    """The wall, phones and the browser: same-origin fetch sends the app's own Origin."""
    r = _make_list(client, {"Origin": OWN, "Sec-Fetch-Site": "same-origin"})
    assert r.status_code == 201


def test_services_without_browser_headers_can_write(client):
    """Jarvis, the email intake (n8n) and scripts send neither Origin nor Sec-Fetch-Site."""
    assert _make_list(client).status_code == 201


def test_the_phone_share_sheet_can_post_a_recipe(client):
    """The installed app's share target: a navigation the browser starts itself."""
    for headers in (
        {"Origin": "null", "Sec-Fetch-Site": "none"},
        {"Sec-Fetch-Site": "none"},
        {"Origin": OWN, "Sec-Fetch-Site": "same-origin"},
    ):
        r = client.post(
            "/recipes/share",
            files={"text": (None, "Grandma's soup\n2 cups stock")},
            headers=headers,
            follow_redirects=False,
        )
        assert r.status_code == 303, headers
        assert "error" not in r.headers["location"]


def test_reads_and_the_calendar_feed_are_not_checked(client):
    """GETs (the feed link, health, the Google sign-in return) pass whatever the Origin."""
    assert client.get("/api/health", headers={"Origin": OTHER}).status_code == 200
    feed = client.get("/api/feeds/token").json()["all_calendars_url"].split("/api", 1)[1]
    r = client.get("/api" + feed, headers={"Sec-Fetch-Site": "cross-site"})
    assert r.status_code == 200


def test_the_apps_own_origin_gets_cors_headers(client):
    r = client.options(
        "/api/lists",
        headers={"Origin": OWN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"},
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == OWN


# --- what is refused ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "headers",
    [
        {"Origin": OTHER},
        {"Origin": OTHER, "Sec-Fetch-Site": "cross-site"},
        {"Origin": "null", "Sec-Fetch-Site": "cross-site"},  # a sandboxed frame on another site
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "same-site"},
        {"Origin": "http://localhost:8081"},  # another port is another origin
    ],
)
def test_another_sites_page_cannot_write(client, headers):
    r = _make_list(client, headers)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "forbidden"


def test_another_sites_form_cannot_share_a_recipe(client):
    r = client.post(
        "/recipes/share",
        files={"text": (None, "soup")},
        headers={"Origin": OTHER, "Sec-Fetch-Site": "cross-site"},
        follow_redirects=False,
    )
    assert r.status_code == 403


@pytest.mark.parametrize("method", ["put", "patch", "delete"])
def test_every_kind_of_write_is_checked(client, method):
    r = getattr(client, method)("/api/lists/1", headers={"Origin": OTHER})
    assert r.status_code == 403


def test_another_origin_gets_no_cors_headers(client):
    r = client.get("/api/health", headers={"Origin": OTHER})
    assert "access-control-allow-origin" not in r.headers


# --- configuration -----------------------------------------------------------------------


def _app(**settings):
    app = FastAPI()

    @app.get("/r")
    def read():
        return {}

    @app.post("/w")
    def write():
        return {}

    origin_guard.install(app, Settings(**settings))
    return TestClient(app)


def test_the_host_name_is_checked_when_allowed_hosts_is_set():
    c = _app(public_base_url="https://cal.example.ts.net", allowed_hosts="cal.example.ts.net,127.0.0.1,kitchen-mantel")
    assert c.get("/r", headers={"Host": "cal.example.ts.net"}).status_code == 200
    assert c.get("/r", headers={"Host": "127.0.0.1:8080"}).status_code == 200  # Jarvis, health check
    assert c.get("/r", headers={"Host": "kitchen-mantel:8080"}).status_code == 200  # n8n
    assert c.get("/r", headers={"Host": "other.example"}).status_code == 400
    assert c.get("/r", headers={"Host": "apps.example.ts.net:8080"}).status_code == 400


def test_cors_origins_adds_origins_and_star_turns_the_check_off():
    c = _app(public_base_url="https://cal.example.ts.net", cors_origins="https://panel.example")
    assert c.post("/w", headers={"Origin": "https://panel.example"}).status_code == 200
    assert c.post("/w", headers={"Origin": "https://cal.example.ts.net"}).status_code == 200
    assert c.post("/w", headers={"Origin": OTHER}).status_code == 403
    assert _app(cors_origins="*").post("/w", headers={"Origin": OTHER}).status_code == 200


def test_allowed_origins():
    s = Settings(public_base_url="https://Cal.Example.ts.net/", cors_origins="")
    assert origin_guard.allowed_origins(s) == ["https://cal.example.ts.net"]
    dev = Settings(public_base_url="http://localhost:8080", cors_origins="")
    assert origin_guard.allowed_origins(dev) == ["http://localhost:5173", "http://localhost:8080"]
