"""What points at a recipe: planned dinners, the wall, and lines sent to the grocery list."""

from concurrent.futures import ThreadPoolExecutor

from app.db import SessionLocal
from app.models import Dinner, Recipe
from app.services import recipes as recipe_service

WALL = "/api/wall/now"
DAY = "/api/dinners/2026-12-24"
INGREDIENTS = ["200 g pasta", "1 jar sauce", "2 cloves garlic", "Salt"]


def recipe(client, title="Pasta", ingredients=INGREDIENTS):
    r = client.post(
        "/api/recipes",
        json={"title": title, "ingredients": ingredients, "steps": [{"text": "Cook."}]},
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def dinner(client):
    rows = client.get("/api/dinners?start=2026-12-24&end=2026-12-24").json()
    return (rows[0]["text"], rows[0]["recipe_id"]) if rows else None


def share(client, path):
    r = client.post("/api/recipes", json={"url": f"https://example.com{path}"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


# ------------------------------------- dinners -------------------------------------


def test_new_dinner_text_clears_the_link_and_the_same_text_keeps_it(client):
    rid = recipe(client, "Tacos")
    r = client.put(DAY, json={"text": "Tacos", "recipe_id": rid})
    assert r.json() == {"day": "2026-12-24", "text": "Tacos", "recipe_id": rid}

    client.put(DAY, json={"text": " Tacos "})
    assert dinner(client) == ("Tacos", rid), "saving without a change is not a new plan"

    client.put(DAY, json={"text": "Pizza"})
    assert dinner(client) == ("Pizza", None), "or tapping Pizza opens the tacos"


def test_a_dinner_link_can_be_changed_or_removed_on_its_own(client):
    a, b = recipe(client, "Tacos"), recipe(client, "Better tacos")
    client.put(DAY, json={"text": "Tacos", "recipe_id": a})
    client.put(DAY, json={"text": "Taco night", "recipe_id": b})
    assert dinner(client) == ("Taco night", b)
    client.put(DAY, json={"text": "Taco night", "recipe_id": None})
    assert dinner(client) == ("Taco night", None)


def test_linking_an_unknown_recipe_changes_nothing(client):
    assert client.put(DAY, json={"text": "Ghost", "recipe_id": 999}).status_code == 404
    assert dinner(client) is None
    client.put(DAY, json={"text": "Pizza"})
    assert client.put(DAY, json={"text": "Ghost", "recipe_id": 999}).status_code == 404
    assert dinner(client) == ("Pizza", None)


# ------------------------------ deleting and duplicates ------------------------------


def test_deleting_a_recipe_keeps_the_dinner_text_and_clears_the_wall(client):
    rid, other = recipe(client, "Tacos"), recipe(client, "Soup")
    client.put(DAY, json={"text": "Tacos", "recipe_id": rid})
    client.put("/api/dinners/2026-12-25", json={"text": "Soup", "recipe_id": other})
    client.put(WALL, json={"recipe_id": rid})

    assert client.delete(f"/api/recipes/{rid}").status_code == 204

    assert dinner(client) == ("Tacos", None)
    wall = client.get(WALL).json()
    assert (wall["recipe_id"], wall["keep_awake"]) == (None, False)
    with SessionLocal() as db:
        assert db.query(Dinner).filter_by(recipe_id=other).count() == 1


def test_a_deleted_recipe_does_not_come_back_as_whatever_reuses_its_id(client):
    rid = recipe(client, "Tacos")
    client.put(DAY, json={"text": "Tacos", "recipe_id": rid})
    client.put(WALL, json={"recipe_id": rid})
    client.delete(f"/api/recipes/{rid}")
    assert recipe(client, "Soup") == rid, "SQLite hands the id out again"
    assert dinner(client) == ("Tacos", None)
    assert client.get(WALL).json()["recipe_id"] is None


def test_deleting_another_recipe_leaves_the_wall_alone(client):
    rid, other = recipe(client, "Tacos"), recipe(client, "Soup")
    before = client.put(WALL, json={"recipe_id": rid}).json()
    client.delete(f"/api/recipes/{other}")
    assert client.get(WALL).json() == before


def test_links_follow_a_duplicate_to_the_recipe_that_was_kept(client, web, monkeypatch):
    web.pages = {"/recipes/chili": "canonical", "/amp/chili": "canonical"}
    kept = share(client, "/recipes/chili")

    ingest = recipe_service.ingest
    monkeypatch.setattr(recipe_service, "ingest", lambda rid: None)
    duplicate = share(client, "/amp/chili")
    client.put(DAY, json={"text": "Chili", "recipe_id": duplicate})
    before = client.put(WALL, json={"recipe_id": duplicate}).json()
    assert before["recipe_id"] == duplicate

    ingest(duplicate)

    after = client.get(WALL).json()
    assert (after["seq"], after["recipe_id"]) == (before["seq"], kept)
    assert (after["title"], after["step_count"] > 0) == ("Chili", True)
    with SessionLocal() as db:
        assert db.get(Recipe, duplicate).merged_into_id == kept
        assert db.query(Dinner).one().recipe_id == kept, "stored, not only followed on reading"

    # The old id still works for anyone holding it, and stores the kept one.
    client.put(DAY, json={"text": "Chili", "recipe_id": duplicate})
    assert dinner(client) == ("Chili", kept)
    assert client.put(WALL, json={"recipe_id": duplicate}).json()["recipe_id"] == kept


# ------------------------------------ groceries ------------------------------------


def groceries(client):
    lists = [row for row in client.get("/api/lists").json() if row["name"].lower() == "groceries"]
    assert len(lists) == 1
    return lists[0]


def unchecked(client):
    return [i["text"] for i in groceries(client)["items"] if not i["checked"]]


def test_ingredients_go_on_the_grocery_list_in_order_and_only_once(client):
    url = f"/api/recipes/{recipe(client)}/groceries"
    r = client.post(url)
    assert r.status_code == 200, r.text
    made = groceries(client)
    assert r.json() == {
        "list_id": made["id"], "list_name": "Groceries", "added": 4, "skipped": 0
    }
    assert unchecked(client) == INGREDIENTS
    positions = [i["sort_order"] for i in made["items"]]
    assert positions == sorted(set(positions)), "equal positions only look right until a reorder"

    again = client.post(url, json={}).json()
    assert (again["added"], again["skipped"]) == (0, 4)
    assert unchecked(client) == INGREDIENTS


def test_an_existing_list_is_used_whatever_its_capitals(client):
    client.post("/api/lists", json={"name": "Hardware"})
    mine = client.post("/api/lists", json={"name": "GROCERIES"}).json()["id"]
    milk = client.post(f"/api/lists/{mine}/items", json={"text": "Milk"}).json()["id"]
    salt = client.post(f"/api/lists/{mine}/items", json={"text": "salt"}).json()["id"]
    client.patch(f"/api/lists/{mine}/items/{salt}", json={"checked": True})

    r = client.post(f"/api/recipes/{recipe(client)}/groceries").json()

    assert (r["list_id"], r["added"]) == (mine, 4), "bought last week, needed again"
    assert unchecked(client) == ["Milk", *INGREDIENTS]
    assert client.get(f"/api/lists/{mine}").json()["items"][0]["id"] == milk


def test_only_the_chosen_lines_are_added(client):
    url = f"/api/recipes/{recipe(client)}/groceries"
    client.post(url, json={"items": ["400 g pasta", "  ", "Salt", " salt "]})
    assert unchecked(client) == ["400 g pasta", "Salt"]


def test_nothing_to_add_makes_no_list(client):
    url = f"/api/recipes/{recipe(client)}/groceries"
    assert client.post(url, json={"items": []}).status_code == 400
    assert client.post("/api/recipes/999/groceries").status_code == 404
    assert client.get("/api/lists").json() == []


def test_a_double_tap_adds_the_lines_once(client):
    url = f"/api/recipes/{recipe(client)}/groceries"
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert {r.status_code for r in pool.map(lambda _: client.post(url), range(8))} == {200}
    assert unchecked(client) == INGREDIENTS


def test_adding_groceries_does_not_count_as_an_edit(client):
    rid = recipe(client)
    before = client.get(f"/api/recipes/{rid}").json()
    client.post(f"/api/recipes/{rid}/groceries")
    assert client.get(f"/api/recipes/{rid}").json() == before
