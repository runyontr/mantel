"""What the wall is showing right now: /api/wall/now."""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import pytest

from app.db import SessionLocal
from app.models import WallNow
from app.timeutil import utcnow_naive

WALL = "/api/wall/now"
EMPTY = {
    "recipe_id": None,
    "recipe_updated_at": None,
    "title": None,
    "step": 0,
    "step_count": 0,
    "scale": 1.0,
    "keep_awake": False,
    "awake_until": None,
}


def recipe(client, title="Pasta", steps=3):
    r = client.post(
        "/api/recipes",
        json={
            "title": title,
            "ingredients": ["200 g pasta"],
            "steps": [{"text": f"Step {n}"} for n in range(1, steps + 1)],
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def show(client, recipe_id):
    r = client.put(WALL, json={"recipe_id": recipe_id})
    assert r.status_code == 200, r.text
    return r.json()


def patch(client, seq, **changes):
    return client.patch(WALL, json={"seq": seq, **changes})


def hours_left(state):
    until = datetime.fromisoformat(state["awake_until"]).replace(tzinfo=None)
    return (until - utcnow_naive()) / timedelta(hours=1)


def set_awake_until(moment):
    with SessionLocal() as db:
        db.get(WallNow, 1).awake_until = moment
        db.commit()


# ------------------------------------ showing ------------------------------------


def test_the_wall_starts_empty(client):
    assert client.get(WALL).json() == {"seq": 0, **EMPTY}


def test_showing_a_recipe_opens_it_on_the_ingredients_page(client):
    saved = recipe(client)
    state = show(client, saved["id"])
    assert state["seq"] == 1
    assert (state["recipe_id"], state["title"]) == (saved["id"], "Pasta")
    assert state["recipe_updated_at"] == saved["updated_at"]
    assert (state["step"], state["step_count"], state["scale"]) == (0, 3, 1.0)
    assert state["keep_awake"] is True
    assert state["awake_until"].endswith("Z"), "times carry their offset"
    assert 1.9 < hours_left(state) <= 2
    assert client.get(WALL).json() == state


def test_showing_the_same_recipe_again_raises_seq_and_starts_over(client):
    rid = recipe(client)["id"]
    first = show(client, rid)
    patch(client, first["seq"], step=2, scale=3)
    again = show(client, rid)
    assert again["seq"] == first["seq"] + 1, "the wall only reacts to a new seq"
    assert (again["step"], again["scale"]) == (0, 1.0)


def test_shows_at_the_same_moment_each_get_their_own_seq(client):
    rid = recipe(client)["id"]
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _: show(client, rid), range(16)))
    assert client.get(WALL).json()["seq"] == 16, "no lost updates"


def test_showing_an_unknown_recipe_leaves_the_wall_alone(client):
    before = show(client, recipe(client)["id"])
    assert client.put(WALL, json={"recipe_id": 999}).status_code == 404
    assert client.get(WALL).json() == before


def test_an_edit_reaches_the_wall(client):
    rid = recipe(client)["id"]
    state = show(client, rid)
    patch(client, state["seq"], step=3)
    edited = client.patch(
        f"/api/recipes/{rid}", json={"title": "Short pasta", "steps": [{"text": "Boil."}]}
    ).json()
    now = client.get(WALL).json()
    assert now["recipe_updated_at"] == edited["updated_at"] != state["recipe_updated_at"]
    assert now["title"] == "Short pasta"
    assert (now["step"], now["step_count"]) == (1, 1), "never past the last step"


# ------------------------------------ cooking ------------------------------------


def test_steps_move_by_number_or_by_one_and_stop_at_the_ends(client):
    seq = show(client, recipe(client)["id"])["seq"]

    def step(**change):
        r = patch(client, seq, **change)
        assert r.status_code == 200, r.text
        return r.json()["step"]

    assert step(step_delta=1) == 1
    assert step(step_delta=1) == 2
    assert step(step=99) == 3
    assert step(step_delta=1) == 3
    assert step(step_delta=-1) == 2
    assert step(step_delta=-99) == 0
    assert step(scale=2) == 0
    state = client.get(WALL).json()
    assert (state["seq"], state["scale"]) == (seq, 2.0), "cooking is not a new show"


def test_next_pressed_twice_at_once_moves_two_steps(client):
    seq = show(client, recipe(client, steps=20)["id"])["seq"]
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _: patch(client, seq, step_delta=1), range(16)))
    assert client.get(WALL).json()["step"] == 16


def test_a_stale_patch_is_refused(client):
    old = show(client, recipe(client, "Tacos")["id"])["seq"]
    current = show(client, recipe(client, "Soup")["id"])
    r = patch(client, old, step=2)
    assert (r.status_code, r.json()["error"]["code"]) == (409, "conflict")
    assert client.get(WALL).json() == current, "someone else's recipe must not move"


@pytest.mark.parametrize(
    "change",
    [
        {"step": -1},
        {"scale": 0},
        {"scale": -1},
        {"keep_awake_minutes": 0},
        {"keep_awake_minutes": 721},
        {"step": 1, "step_delta": 1},
    ],
)
def test_nonsense_changes_are_refused(client, change):
    state = show(client, recipe(client)["id"])
    assert patch(client, state["seq"], **change).status_code in (400, 422)
    assert client.get(WALL).json() == state


# ------------------------------------- awake -------------------------------------


def test_any_patch_keeps_the_wall_awake_for_two_more_hours(client):
    seq = show(client, recipe(client)["id"])["seq"]
    set_awake_until(utcnow_naive() + timedelta(minutes=1))
    assert 1.9 < hours_left(patch(client, seq, step=1).json()) <= 2


def test_a_long_timer_keeps_it_awake_longer_and_a_step_does_not_cut_that_short(client):
    seq = show(client, recipe(client)["id"])["seq"]
    assert 4.9 < hours_left(patch(client, seq, keep_awake_minutes=300).json()) <= 5
    assert 4.9 < hours_left(patch(client, seq, step=1).json()) <= 5
    assert 4.9 < hours_left(patch(client, seq, keep_awake_minutes=10).json()) <= 5


def test_an_expired_recipe_reads_as_an_empty_wall(client):
    seq = show(client, recipe(client)["id"])["seq"]
    patch(client, seq, step=2, scale=2)
    set_awake_until(utcnow_naive() - timedelta(seconds=1))
    assert client.get(WALL).json() == {"seq": seq, **EMPTY}, "or the screen stays on all night"
    assert patch(client, seq, step=1).status_code == 409
    assert client.get(WALL).json()["keep_awake"] is False


# ------------------------------------ dismissing ------------------------------------


def test_done_empties_the_wall_and_keeps_the_recipe(client):
    rid = recipe(client)["id"]
    seq = show(client, rid)["seq"]
    for _ in range(2):
        assert client.delete(f"{WALL}?seq={seq}").status_code == 204
        assert client.get(WALL).json() == {"seq": seq, **EMPTY}
    assert client.get(f"/api/recipes/{rid}").status_code == 200
    assert patch(client, seq, step=1).status_code == 409
    assert show(client, rid)["seq"] == seq + 1


def test_a_stale_dismiss_does_not_close_someone_elses_recipe(client):
    old = show(client, recipe(client, "Tacos")["id"])["seq"]
    current = show(client, recipe(client, "Soup")["id"])
    assert client.delete(f"{WALL}?seq={old}").status_code == 204
    assert client.get(WALL).json() == current
    assert client.delete(WALL).status_code == 422, "a dismiss must say what it is dismissing"


# ------------------------------------- show_now -------------------------------------


def test_show_now_is_on_the_wall_before_the_page_is_fetched(client, web):
    during = []

    def page():
        during.append(client.get(WALL).json())
        return "plain"

    web.pages = {"/tacos": page}
    r = client.post("/api/recipes", json={"url": "https://example.com/tacos", "show_now": True})
    assert r.status_code == 201
    assert during[0]["recipe_id"] == r.json()["id"], "a slow site must not hold up the wall"
    assert (during[0]["title"], during[0]["step_count"]) == ("example.com", 0)

    after = client.get(WALL).json()
    assert (after["seq"], after["title"], after["step_count"]) == (1, "Weeknight Tacos", 3)
    assert after["recipe_updated_at"] > during[0]["recipe_updated_at"], "so the wall reloads it"


def test_show_now_works_for_a_saved_link_and_a_typed_recipe(client, web):
    web.pages = {"/tacos": "plain"}
    link = {"url": "https://example.com/tacos"}
    rid = client.post("/api/recipes", json=link).json()["id"]
    assert client.get(WALL).json()["seq"] == 0, "saving alone shows nothing"

    assert client.post("/api/recipes", json={**link, "show_now": True}).status_code == 200
    state = client.get(WALL).json()
    assert (state["seq"], state["recipe_id"]) == (1, rid)

    typed = {"title": "Eggs", "ingredients": ["1 egg"], "steps": [{"text": "Boil."}]}
    client.post("/api/recipes", json={**typed, "show_now": True})
    state = client.get(WALL).json()
    assert (state["seq"], state["title"]) == (2, "Eggs")


def test_a_refused_link_does_not_touch_the_wall(client):
    before = show(client, recipe(client)["id"])
    r = client.post("/api/recipes", json={"url": "http://192.168.1.1/", "show_now": True})
    assert r.status_code == 400
    assert client.get(WALL).json() == before


# --------------------------------------- log ---------------------------------------


@pytest.mark.parametrize(
    ("path", "logged"),
    [(WALL, False), (f"{WALL}?seq=3", False), ("/api/recipes", True), (f"{WALL}here", True)],
)
def test_the_once_a_second_poll_stays_out_of_the_access_log(path, logged):
    logger = logging.getLogger("uvicorn.access")
    # The arguments uvicorn logs a request with.
    args = ("10.0.0.2:5000", "GET", path, "1.1", 200)
    record = logger.makeRecord(
        logger.name, logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d', args, None
    )
    assert bool(logger.filter(record)) is logged
