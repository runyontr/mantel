"""What Android's share menu posts (share_target in frontend/public/manifest.webmanifest)."""

import re

import pytest

from app.routers.share import shared_url

pytestmark = pytest.mark.usefixtures("web")


def share(client, **fields) -> str:
    """Posts as Android does, and returns where the phone is sent."""
    # (None, value) makes a multipart field that isn't a file.
    parts = {name: (None, value) for name, value in fields.items()}
    r = client.post("/recipes/share", files=parts or {"title": (None, "")}, follow_redirects=False)
    assert r.status_code == 303, r.text
    return r.headers["location"]


def shared_recipe(client, location: str) -> dict:
    found = re.fullmatch(r"/recipes/share\?id=(\d+)", location)
    assert found, location
    return client.get(f"/api/recipes/{found[1]}").json()


def test_a_shared_link_is_saved_and_read(client, web):
    web.pages = {"/tacos": "plain"}
    saved = shared_recipe(client, share(client, url="https://example.com/tacos"))
    assert (saved["status"], saved["title"]) == ("ready", "Weeknight Tacos")


def test_a_link_is_found_among_the_words_around_it(client, web):
    web.pages = {"/tacos": "plain"}
    location = share(client, title="Secret", text="Try this (https://example.com/tacos). Yum")
    assert shared_recipe(client, location)["source_url"] == "https://example.com/tacos"
    assert "Secret" not in location and "Yum" not in location


def test_sharing_a_link_twice_gives_one_recipe(client, web):
    web.pages = {"/tacos": "plain"}
    first = share(client, text="https://example.com/tacos")
    assert share(client, text="https://example.com/tacos?utm_source=x") == first
    assert len(client.get("/api/recipes").json()) == 1


@pytest.mark.parametrize(
    "link",
    [
        "http://192.168.1.1/admin",
        "https://example.com:8443/x",
        "https://example.com/" + "x" * 2000,
    ],
)
def test_a_link_we_will_not_open_is_refused_without_saving(client, link):
    assert share(client, title="Secret", text=f"Secret {link}") == "/recipes/share?error=refused"
    assert client.get("/api/recipes").json() == []


def test_text_without_a_link_is_kept_to_type_the_recipe_from(client):
    location = share(client, title="Mum's pasta", text="Boil 200 g pasta.\nHeat the sauce.")
    assert re.fullmatch(r"/recipes/\d+", location), "nothing that was shared is in the address"

    saved = client.get(f"/api{location}").json()
    assert (saved["status"], saved["title"]) == ("needs_parsing", "Mum's pasta")
    assert saved["page_text"] == "Boil 200 g pasta.\nHeat the sauce."
    assert saved["source_url"] is None

    typed = {"ingredients": ["200 g pasta"], "steps": [{"text": "Boil."}]}
    assert client.patch(f"/api{location}", json=typed).json()["status"] == "ready"


def test_shared_text_is_capped_and_named_after_its_first_line_when_untitled(client):
    location = share(client, text="\n  Pancakes \n" + "x" * 70_000)
    saved = client.get(f"/api{location}").json()
    assert saved["title"] == "Pancakes"
    assert len(saved["page_text"]) <= 60_000


def test_an_empty_share_saves_nothing(client):
    assert share(client) == "/recipes/share?error=nolink"
    assert share(client, title=" ", text="\n", url="") == "/recipes/share?error=nolink"
    assert client.get("/api/recipes").json() == []


@pytest.mark.parametrize(
    ("fields", "expected"),
    [
        # The same cases as sharedUrl.test.ts: the two must agree.
        (("https://a.com/1", "https://b.com/2", "https://c.com/3"), "https://a.com/1"),
        (("", "https://b.com/2", "https://c.com/3"), "https://b.com/2"),
        (("not a link", "nor this", "https://c.com/3"), "https://c.com/3"),
        (("", "https://a.com/1 https://b.com/2", ""), "https://a.com/1"),
        (("", "“https://example.com/x”", ""), "https://example.com/x"),
        (("", "https://example.com/x, it is good", ""), "https://example.com/x"),
        (("", "https://example.com/Pie_(dish)", ""), "https://example.com/Pie_(dish)"),
        (("", "https://example.com/x?a=1&b=2#top", ""), "https://example.com/x?a=1&b=2#top"),
        (("javascript:alert(1)", "ftp://example.com", "https://"), None),
        (("", "https://[broken https://example.com/x", ""), "https://example.com/x"),
    ],
)
def test_the_first_link_in_url_then_text_then_title_is_used(fields, expected):
    assert shared_url(*fields) == expected
