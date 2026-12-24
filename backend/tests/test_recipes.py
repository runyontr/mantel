"""Saving recipes through the API, with links answered by the fake web in fake_web.py."""

import io
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.db import SessionLocal, engine
from app.main import app
from app.models import Recipe
from app.services import photos as photo_service
from app.services import recipes as recipe_service
from app.services.recipes import normalize_url
from app.timeutil import utcnow_naive

pytestmark = pytest.mark.usefixtures("web")
real_ingest = recipe_service.ingest

TYPED = {
    "title": "Mum's pasta",
    "ingredients": ["200 g pasta", "1 jar sauce"],
    "steps": [{"text": "Boil."}, {"section": "Sauce", "text": "Heat."}],
    "servings": 2,
}


def jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 80, 20)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def clean_photo_dir():
    def clean():
        for f in photo_service.photo_dir().glob("*"):
            f.unlink()

    clean()
    yield
    clean()


@pytest.fixture
def no_ingest(monkeypatch):
    """Leave links `fetching`; the test runs `real_ingest` itself, when it wants to."""
    monkeypatch.setattr(recipe_service, "ingest", lambda rid: None)


def save(client, url, status=201):
    r = client.post("/api/recipes", json={"url": url})
    assert r.status_code == status, r.text
    return client.get(f"/api/recipes/{r.json()['id']}").json()


def edit_row(recipe_id, **values):
    with SessionLocal() as db:
        row = db.get(Recipe, recipe_id)
        for name, value in values.items():
            setattr(row, name, value)
        db.commit()


# ------------------------------------ saving ------------------------------------


def test_a_link_is_answered_at_once_and_filled_in_afterwards(client, web):
    web.pages = {"/tacos": "plain", "/img/tacos.jpg": jpeg()}

    r = client.post("/api/recipes", json={"url": "https://www.example.com/tacos"})
    assert r.status_code == 201
    first = r.json()
    assert (first["status"], first["title"]) == ("fetching", "example.com")

    saved = client.get(f"/api/recipes/{first['id']}").json()
    assert (saved["status"], saved["title"]) == ("ready", "Weeknight Tacos")
    assert saved["site_name"] == "Example Kitchen"
    assert saved["ingredients"][1] == "½ cup salsa"
    assert saved["steps"][0] == {"section": None, "text": "Brown the beef for 8-10 minutes."}
    assert (saved["servings"], saved["yield_text"], saved["total_minutes"]) == (4, "4 servings", 30)
    assert saved["created_at"].endswith("Z"), "times carry their offset"

    image = client.get(saved["image_url"])
    assert image.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(image.content)).format == "JPEG", "re-encoded, not passed through"


def test_a_recipe_without_a_working_picture_is_still_saved(client, web):
    web.pages = {"/tacos": "plain", "/img/tacos.jpg": b"not an image"}
    saved = save(client, "https://example.com/tacos")
    assert saved["status"] == "ready"
    assert saved["image_url"] is None
    assert client.get(f"/api/recipes/{saved['id']}/image").status_code == 404


def test_the_text_is_saved_before_the_picture_is_tried(client, web):
    seen = []

    def picture():
        seen.append(client.get("/api/recipes").json()[0]["status"])
        return 500

    web.pages = {"/tacos": "plain", "/img/tacos.jpg": picture}
    save(client, "https://example.com/tacos")
    assert seen == ["ready"], "a slow picture must not hold back the recipe"


def test_a_typed_recipe_is_ready_at_once(client):
    r = client.post("/api/recipes", json=TYPED)
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "ready"
    assert body["steps"][1] == {"section": "Sauce", "text": "Heat."}
    assert client.post("/api/recipes", json=TYPED).json()["id"] != body["id"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"url": "  "},
        {"title": "No steps", "ingredients": ["1 egg"]},
        {**TYPED, "ingredients": ["  "]},
        {**TYPED, "url": "https://example.com/x"},
        {**TYPED, "source_url": "javascript:alert(1)"},
        {"url": "http://192.168.1.1/"},
        {"url": "http://100.64.0.9/"},
        {"url": "https://example.com:8443/"},
        {"url": "https://me:pw@example.com/"},
        {"url": "tacos"},
    ],
)
def test_unusable_requests_are_refused_and_save_nothing(client, web, payload):
    r = client.post("/api/recipes", json=payload)
    assert r.status_code == 400
    assert r.json()["error"]["message"]
    assert client.get("/api/recipes").json() == []
    assert web.calls == []


def test_a_page_without_recipe_data_keeps_its_text(client, web):
    web.pages = {"/bread": "no_jsonld"}
    saved = save(client, "https://example.com/bread")
    assert (saved["status"], saved["title"]) == ("needs_parsing", "Grandma's Bread")
    assert "3 cups flour" in saved["page_text"]


def test_a_link_that_cannot_be_read_says_why(client, web):
    web.pages = {"/pic": jpeg()}
    assert "404" in save(client, "https://example.com/missing")["error"]
    assert "isn't a web page" in save(client, "https://example.com/pic")["error"]
    private = save(client, "https://router.lan/")
    assert private["status"] == "failed"
    assert "private network" in private["error"]


def test_an_unexpected_error_does_not_leave_the_recipe_fetching(client, web, monkeypatch):
    def boom(*args):
        raise RuntimeError("bug")

    monkeypatch.setattr(recipe_service, "parse_page", boom)
    web.pages = {"/tacos": "plain"}
    assert save(client, "https://example.com/tacos")["status"] == "failed"


def test_half_an_emoji_in_the_recipe_does_not_stop_it_being_saved_or_read(client, web):
    web.pages = {"/tacos": "half_emoji"}
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]

    r = client.get(f"/api/recipes/{rid}")

    assert r.status_code == 200
    saved = r.json()
    assert (saved["status"], saved["title"]) == ("ready", "Tacos ?")
    assert saved["yield_text"] == "4 servings ?"
    assert saved["ingredients"] == ["8 tortillas ?", "1 lime 🍋"], "a whole emoji is kept"
    assert saved["steps"] == [{"section": "Fill ?", "text": "Fold ? and serve."}]


def test_an_error_while_saving_does_not_leave_the_recipe_fetching(client, web, monkeypatch):
    def boom(*args):
        raise RuntimeError("bug")

    web.pages = {"/tacos": "plain"}
    with monkeypatch.context() as broken:
        broken.setattr(recipe_service, "_finish", boom)
        saved = save(client, "https://example.com/tacos")
    assert saved["status"] == "failed"
    assert saved["error"] == "Something went wrong while saving that recipe."
    assert save(client, "https://example.com/tacos", status=200)["status"] == "ready"


def test_many_slow_links_leave_the_calendar_answering(client, web):
    """More links than the server has threads (40), none of them finishing."""
    release = threading.Event()
    lock = threading.Lock()
    active, busiest = 0, 0

    def slow():
        nonlocal active, busiest
        with lock:
            active += 1
            busiest = max(busiest, active)
        release.wait(20)
        with lock:
            active -= 1
        return 500

    web.pages = {f"/{n}": slow for n in range(45)}
    pool = ThreadPoolExecutor(max_workers=46)
    try:
        shares = [
            pool.submit(client.post, "/api/recipes", json={"url": f"https://example.com/{n}"})
            for n in range(45)
        ]
        until = time.monotonic() + 5
        while time.monotonic() < until:
            with SessionLocal() as db:
                if db.query(Recipe).count() == 45:
                    break
            time.sleep(0.05)
        assert pool.submit(client.get, "/api/calendars").result(timeout=5).status_code == 200
    finally:
        release.set()
        pool.shutdown()
    assert {s.result().status_code for s in shares} == {201}
    assert busiest == recipe_service.MAX_FETCHES
    assert {r["status"] for r in client.get("/api/recipes").json()} == {"failed"}


def test_a_retry_holds_no_database_connection_while_it_fetches(client, web):
    """There are only 15, shared with everything else, and a slow site takes 15 seconds."""
    save(client, "https://example.com/tacos")
    held = []

    def page():
        held.append(engine.pool.checkedout())
        return "plain"

    web.pages = {"/tacos": page}
    save(client, "https://example.com/tacos", status=200)
    assert held == [0]


def test_a_page_in_an_old_encoding_is_decoded(client, web, monkeypatch):
    html = '<meta charset="windows-1252"><title>Crème brûlée</title>'.encode("cp1252")
    page = httpx.Response(200, content=html, headers={"content-type": "text/html"})
    monkeypatch.setattr(web, "handle", lambda request: page)
    assert save(client, "https://example.com/creme")["title"] == "Crème brûlée"


# ----------------------------------- one recipe -----------------------------------


@pytest.mark.parametrize(
    ("url", "key"),
    [
        ("HTTPS://Example.COM:443/Tacos/#step-2", "https://example.com/Tacos"),
        ("https://example.com/t?utm_source=x&id=7&fbclid=1&gclid=2", "https://example.com/t?id=7"),
        ("https://example.com/t/?b=2&a=1", "https://example.com/t?b=2&a=1"),
        ("http://example.com:80/", "http://example.com"),
        ("http://example.com:443/x", "http://example.com:443/x"),
    ],
)
def test_normalize_url(url, key):
    assert normalize_url(url) == key
    assert normalize_url(key) == key


def test_tracking_parameters_do_not_make_a_second_recipe(client, web):
    web.pages = {"/tacos": "plain"}
    first = save(client, "https://example.com/tacos?utm_source=pinterest")
    again = save(client, "https://EXAMPLE.com/tacos/?fbclid=abc#comments", status=200)
    assert again["id"] == first["id"]
    assert web.calls.count("/tacos") == 1, "a ready recipe is not fetched again"


def test_two_links_with_one_canonical_become_one_recipe(client, web):
    web.pages = {"/recipes/chili": "canonical", "/amp/chili": "canonical"}
    first = save(client, "https://www.example.com/recipes/chili")
    second = client.post("/api/recipes", json={"url": "https://m.example.com/amp/chili"})
    assert second.status_code == 201, "nobody can know until the page is read"

    alias = second.json()["id"]
    assert client.get(f"/api/recipes/{alias}").json()["id"] == first["id"]
    assert [r["id"] for r in client.get("/api/recipes").json()] == [first["id"]]
    assert save(client, "https://m.example.com/amp/chili", status=200)["id"] == first["id"]
    assert client.patch(f"/api/recipes/{alias}", json={"title": "Best"}).json()["id"] == first["id"]


def test_a_canonical_seen_on_a_failed_read_gives_way_to_the_one_that_worked(client, web):
    web.pages = {"/recipes/chili": "no_jsonld", "/amp/chili": "canonical"}
    first = save(client, "https://example.com/recipes/chili")
    edit_row(first["id"], canonical_key="https://www.example.com/recipes/chili")

    second = save(client, "https://example.com/amp/chili")

    assert second["status"] == "ready"
    kept = client.get(f"/api/recipes/{first['id']}").json()
    assert (kept["id"], kept["title"]) == (second["id"], "Chili")
    assert len(client.get("/api/recipes").json()) == 1


def test_a_homepage_canonical_is_ignored(client, web):
    web.pages = {"/stew": "homepage_canonical", "/other-stew": "homepage_canonical"}
    a = save(client, "https://example.com/stew")
    b = save(client, "https://example.com/other-stew")
    assert a["id"] != b["id"], "believing it would merge the whole site into one recipe"
    assert len(client.get("/api/recipes").json()) == 2


def test_a_canonical_on_another_site_is_ignored(client, web):
    web.pages = {"/recipes/chili": "canonical", "/copy": "canonical"}
    a = save(client, "https://example.com/recipes/chili")
    b = save(client, "https://copycat.example/copy")
    assert a["id"] != b["id"]


def test_the_same_link_shared_twice_at_once_gives_one_row(client, no_ingest):
    barrier = threading.Barrier(6)
    results = []

    def share():
        barrier.wait()
        r = client.post("/api/recipes", json={"url": "https://example.com/tacos"})
        results.append((r.status_code, r.json().get("id")))

    threads = [threading.Thread(target=share) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(code for code, _ in results) == [200] * 5 + [201]
    assert len({rid for _, rid in results}) == 1


def test_losing_the_race_to_save_a_link_returns_the_winner(client, no_ingest, monkeypatch):
    """The same, but certain to hit the unique constraint rather than likely to."""
    winner = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()
    lookup = recipe_service._by_url_key
    answers = [None]  # the first look happened before the winner committed
    monkeypatch.setattr(
        recipe_service,
        "_by_url_key",
        lambda db, key: answers.pop() if answers else lookup(db, key),
    )
    r = client.post("/api/recipes", json={"url": "https://example.com/tacos"})
    assert (r.status_code, r.json()["id"]) == (200, winner["id"])


# ------------------------------ typing versus fetching ------------------------------


def test_a_late_fetch_does_not_overwrite_what_was_typed(client, web, no_ingest):
    web.pages = {"/tacos": "plain"}
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]
    typed = {k: TYPED[k] for k in ("title", "ingredients", "steps")}
    assert client.patch(f"/api/recipes/{rid}", json=typed).json()["status"] == "ready"

    real_ingest(rid, web.transport)

    after = client.get(f"/api/recipes/{rid}").json()
    assert (after["title"], after["ingredients"]) == (TYPED["title"], TYPED["ingredients"])


def test_typing_that_lands_during_the_fetch_wins(client, web, no_ingest):
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]

    def person_types_while_the_page_loads():
        client.patch(f"/api/recipes/{rid}", json={"title": "Ours", "ingredients": ["1 egg"]})
        return "plain"

    web.pages = {"/tacos": person_types_while_the_page_loads}
    real_ingest(rid, web.transport)

    after = client.get(f"/api/recipes/{rid}").json()
    assert (after["title"], after["ingredients"]) == ("Ours", ["1 egg"])
    assert after["status"] == "ready"
    assert len(after["steps"]) == 3, "what wasn't typed still comes from the page"


def test_a_recipe_finished_by_hand_during_the_fetch_is_left_alone(client, web, no_ingest):
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]
    typed = {"ingredients": ["1 egg"], "steps": [{"text": "Boil."}]}
    finished = {}

    def person_finishes_while_the_page_loads():
        finished.update(client.patch(f"/api/recipes/{rid}", json=typed).json())
        return "plain"

    web.pages = {"/tacos": person_finishes_while_the_page_loads}
    real_ingest(rid, web.transport)

    assert finished["status"] == "ready"
    assert client.get(f"/api/recipes/{rid}").json() == finished, (
        "servings for the site's recipe would scale somebody else's amounts"
    )


def test_a_recipe_deleted_during_the_fetch_stays_deleted(client, web, no_ingest):
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]
    new = []

    def deleted_and_id_reused():
        client.delete(f"/api/recipes/{rid}")
        new.append(client.post("/api/recipes", json={"url": "https://example.com/b"}).json()["id"])
        return "plain"

    web.pages = {"/tacos": deleted_and_id_reused}
    real_ingest(rid, web.transport)

    assert new == [rid], "SQLite hands the id out again, which is what makes this dangerous"
    assert client.get(f"/api/recipes/{rid}").json()["status"] == "fetching"


def test_a_picture_that_arrives_after_a_delete_leaves_no_file(client, web, no_ingest):
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]

    def picture():
        client.delete(f"/api/recipes/{rid}")
        return jpeg()

    web.pages = {"/tacos": "plain", "/img/tacos.jpg": picture}
    real_ingest(rid, web.transport)

    assert list(photo_service.photo_dir().glob("*")) == []


def test_typing_in_a_link_that_failed_completes_it(client, web):
    failed = save(client, "https://example.com/missing")
    r = client.post("/api/recipes", json={**TYPED, "source_url": "https://example.com/missing"})
    assert (r.status_code, r.json()["id"]) == (200, failed["id"])
    assert (r.json()["status"], r.json()["error"]) == ("ready", None)


def test_typing_never_replaces_a_ready_recipe_and_is_not_dropped_either(client, web):
    web.pages = {"/tacos": "plain"}
    ready = save(client, "https://example.com/tacos")
    r = client.post("/api/recipes", json={**TYPED, "source_url": "https://example.com/tacos"})
    assert r.status_code == 201
    assert r.json()["title"] == TYPED["title"]
    assert client.get(f"/api/recipes/{ready['id']}").json()["title"] == "Weeknight Tacos"
    assert save(client, "https://example.com/tacos", status=200)["id"] == ready["id"]


# ------------------------------------- retry -------------------------------------


@pytest.mark.parametrize("first_try", [500, "no_jsonld"])
def test_sharing_again_retries_a_link_that_did_not_work(client, web, first_try):
    web.pages = {"/tacos": first_try}
    saved = save(client, "https://example.com/tacos")
    web.pages = {"/tacos": "plain"}
    again = save(client, "https://example.com/tacos", status=200)
    assert (again["id"], again["status"], again["title"]) == (
        saved["id"],
        "ready",
        "Weeknight Tacos" if first_try == 500 else "Grandma's Bread",
    )
    assert again["error"] is None and again["page_text"] is None


def test_a_fetch_in_progress_is_not_doubled_but_an_abandoned_one_is_retried(
    client, web, no_ingest, monkeypatch
):
    started = []
    monkeypatch.setattr(recipe_service, "ingest", started.append)
    rid = client.post("/api/recipes", json={"url": "https://example.com/tacos"}).json()["id"]
    client.post("/api/recipes", json={"url": "https://example.com/tacos"})
    assert started == [rid]

    edit_row(rid, fetch_started_at=utcnow_naive() - timedelta(seconds=61))
    client.post("/api/recipes", json={"url": "https://example.com/tacos"})
    assert started == [rid, rid], "a restart mid-fetch must not leave it fetching for ever"


def test_a_restart_fails_the_links_it_interrupted_and_they_can_be_retried(client, web, no_ingest):
    old = save(client, "https://example.com/tacos")["id"]
    recent = save(client, "https://example.com/bread")["id"]
    edit_row(old, fetch_started_at=utcnow_naive() - timedelta(hours=1))
    edit_row(recent, fetch_started_at=utcnow_naive() - timedelta(seconds=1))

    with TestClient(app):  # starts the app again on the same database
        pass

    for rid in (old, recent):
        failed = client.get(f"/api/recipes/{rid}").json()
        assert failed["status"] == "failed", "no fetch survives a restart, however new"
        assert failed["error"] == "The app restarted while reading this one. Try again."
    assert save(client, "https://example.com/tacos", status=200)["status"] == "fetching"


# ---------------------------------- the other routes ----------------------------------


def test_the_list_is_newest_first_and_can_be_searched(client, web):
    web.pages = {"/tacos": "plain"}
    save(client, "https://example.com/tacos")
    save(client, "https://example.com/missing")
    client.post("/api/recipes", json={**TYPED, "title": "100% rye"})

    def titles(query=""):
        return [r["title"] for r in client.get(f"/api/recipes{query}").json()]

    assert titles() == ["100% rye", "example.com", "Weeknight Tacos"]
    assert titles("?q=TACO") == ["Weeknight Tacos"]
    assert titles("?q=%25") == ["100% rye"], "a % is searched for, not a wildcard"
    assert titles("?status=failed") == ["example.com"]
    assert client.get("/api/recipes?status=nonsense").status_code == 422
    assert "ingredients" not in client.get("/api/recipes").json()[0]


def test_editing_completes_a_recipe_once_it_has_both_parts(client, web):
    web.pages = {"/bread": "no_jsonld"}
    rid = save(client, "https://example.com/bread")["id"]
    url = f"/api/recipes/{rid}"

    half = client.patch(url, json={"ingredients": ["3 cups flour", " "]}).json()
    assert (half["status"], half["ingredients"]) == ("needs_parsing", ["3 cups flour"])
    save(client, "https://example.com/bread", status=200)
    assert client.get(url).json()["ingredients"] == ["3 cups flour"], "a retry keeps typing"

    done = client.patch(url, json={"steps": [{"text": "Bake."}]}).json()
    assert (done["status"], done["page_text"]) == ("ready", None)


def test_editing_with_a_stale_expected_status_changes_nothing(client):
    rid = client.post("/api/recipes", json=TYPED).json()["id"]
    url = f"/api/recipes/{rid}"
    r = client.patch(url, json={"title": "Robot", "expected_status": "needs_parsing"})
    assert (r.status_code, r.json()["error"]["code"]) == (409, "conflict")
    assert client.get(url).json()["title"] == TYPED["title"]
    assert client.patch(url, json={"title": "Me", "expected_status": "ready"}).status_code == 200


def test_a_ready_recipe_cannot_be_emptied(client):
    rid = client.post("/api/recipes", json=TYPED).json()["id"]
    for bad in ({"ingredients": []}, {"steps": None}, {"title": " "}):
        assert client.patch(f"/api/recipes/{rid}", json=bad).status_code == 400
    after = client.get(f"/api/recipes/{rid}").json()
    assert after["ingredients"] == TYPED["ingredients"]
    assert client.patch(f"/api/recipes/{rid}", json={"servings": None}).json()["servings"] is None


def test_deleting_removes_the_recipe_its_duplicates_and_its_picture(client, web):
    web.pages = {"/recipes/chili": "canonical", "/amp/chili": "canonical"}
    kept = save(client, "https://example.com/recipes/chili")["id"]
    save(client, "https://example.com/amp/chili")
    stored = photo_service.store(jpeg(), None)["filename"]
    edit_row(kept, image_file=stored)

    assert client.delete(f"/api/recipes/{kept}").status_code == 204

    with SessionLocal() as db:
        assert db.query(Recipe).count() == 0
    assert list(photo_service.photo_dir().glob("*")) == []
    assert client.delete(f"/api/recipes/{kept}").status_code == 404
    web.pages = {"/amp/chili": "canonical"}
    assert save(client, "https://example.com/amp/chili")["status"] == "ready", "can be saved again"


def test_unknown_recipes_are_404(client):
    for method, path in [("GET", ""), ("PATCH", ""), ("DELETE", ""), ("GET", "/image")]:
        r = client.request(method, f"/api/recipes/999{path}", json={})
        assert r.status_code == 404
