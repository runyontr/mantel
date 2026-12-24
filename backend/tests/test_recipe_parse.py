"""Reading recipes out of web pages. The pages in fixtures/recipes are hand-written, one per
shape that real sites use."""

import json
import time
from pathlib import Path

import pytest

from app.services import recipe_parse
from app.services.recipe_parse import parse_minutes, parse_page, parse_yield

FIXTURES = Path(__file__).parent / "fixtures" / "recipes"
BASE = "https://example.com/recipes/x"


def page(name: str):
    return parse_page((FIXTURES / f"{name}.html").read_text(encoding="utf-8"), BASE)


def with_recipe(**fields):
    data = {
        "@type": "Recipe",
        "name": "X",
        "recipeIngredient": ["1 egg"],
        "recipeInstructions": "Boil.",
        **fields,
    }
    return parse_page(f'<script type="application/ld+json">{json.dumps(data)}</script>', BASE)


def texts(recipe):
    return [s["text"] for s in recipe.steps]


def test_a_plain_recipe_is_read_completely():
    parsed = page("plain")
    r = parsed.recipe

    assert r.title == "Weeknight Tacos"
    assert r.ingredients == ["1 lb ground beef", "½ cup salsa", "8 corn tortillas"]
    assert texts(r) == [
        "Brown the beef for 8-10 minutes.",
        "Stir in the salsa & simmer.",
        "Fill the tortillas.",
    ]
    assert (r.yield_text, r.servings, r.total_minutes) == ("4 servings", 4, 30)
    assert r.image_url == "https://example.com/img/tacos.jpg", "relative links need the page's"
    assert parsed.site_name == "Example Kitchen"


def test_a_recipe_inside_a_graph_is_found_and_an_incomplete_one_is_passed_over():
    r = page("graph").recipe

    assert r.title == "Lentil Soup"
    assert r.servings == 6
    assert r.total_minutes == 75, "no totalTime, so prep plus cook"
    assert r.image_url == "https://cdn.example.com/soup.png"


def test_a_type_given_as_a_list_counts():
    r = page("type_list").recipe
    assert r.title == "Pancakes"
    assert texts(r) == ["Mix.", "Fry."]


def test_section_names_stay_with_their_steps():
    assert page("sections").recipe.steps == [
        {"section": "For the cake", "text": "Beat the eggs."},
        {"section": "For the cake", "text": "Bake for 1 hour."},
        {"section": "For the frosting", "text": "Whip the cream."},
        {"section": None, "text": "Stack and serve."},
    ]


def test_instructions_in_one_string_become_steps_without_their_own_numbers():
    assert texts(page("string_steps").recipe) == [
        "Rinse the rice.",
        "Boil the water.",
        "Cook for 15 minutes.",
    ]


def test_a_broken_block_does_not_hide_the_good_one_after_it():
    r = page("broken_then_good").recipe
    assert r is not None, "one bad script must not stop the rest being read"
    assert r.title == "Toast"
    assert texts(r) == ["Toast the bread", "until golden."]


def test_a_page_without_recipe_data_still_returns_its_text():
    parsed = page("no_jsonld")

    assert parsed.recipe is None
    assert parsed.title == "Grandma's Bread"
    assert parsed.text.splitlines() == [
        "Grandma's Bread",
        "3 cups flour",
        "1 tsp salt",
        "Knead & bake.",
    ]


def test_page_text_is_capped():
    assert len(parse_page("<p>" + "word " * 50_000, BASE).text) == 60_000


def test_canonical_is_reported():
    assert page("canonical").canonical == "https://www.example.com/recipes/chili/"
    assert page("plain").canonical is None


@pytest.mark.parametrize(
    "markup",
    [
        "",
        "<",
        "<![foo[ <p>x",
        "<!--",
        "<script type='application/ld+json'>",
        "<script type='application/ld+json'>" + "[" * 100_000 + "</script>",
        "<script type='application/ld+json'>null</script>",
        "<link rel=canonical href='http://[bad'>",
        "<title>unclosed",
    ],
)
def test_bad_markup_never_raises(markup):
    assert parse_page(markup, BASE).recipe is None


@pytest.mark.parametrize(
    "fields",
    [
        {"name": None, "image": 7, "recipeYield": {}, "totalTime": 30},
        {"name": ["X"], "image": [None, {"url": None}], "recipeYield": [None], "totalTime": []},
        {"image": "javascript:alert(1)", "recipeYield": True, "@type": ["Recipe", None]},
        {"recipeIngredient": ["1 egg", None, 3, {"name": "salt"}, [], ""]},
        {"recipeInstructions": [None, 5, {"text": None}, "Boil.", {"itemListElement": None}]},
    ],
)
def test_wrong_types_are_skipped_not_fatal(fields):
    r = with_recipe(**fields).recipe
    assert texts(r) == ["Boil."]
    assert r.ingredients[0] == "1 egg"
    assert r.image_url is None


def test_a_page_of_unclosed_tags_is_read_in_linear_time():
    start = time.monotonic()
    with_recipe(recipeInstructions="<a" * 500_000)
    assert time.monotonic() - start < 5, "a hostile page must not tie up a worker"


def test_reading_stops_at_the_cap_instead_of_trimming_afterwards(monkeypatch):
    calls = []
    real = recipe_parse._lines
    monkeypatch.setattr(recipe_parse, "_lines", lambda *a: calls.append(1) or real(*a))
    r = with_recipe(recipeIngredient=["1 egg"] * 5000, recipeInstructions=["Boil."] * 5000).recipe
    assert (len(r.ingredients), len(r.steps)) == (300, 300)
    assert len(calls) < 700, "a page can list a million"

    r = with_recipe(recipeIngredient="1 egg\n" * 5000, recipeInstructions="Boil.\n" * 5000).recipe
    assert (len(r.ingredients), len(r.steps)) == (300, 300)
    assert len(recipe_parse._string_steps("Boil.\n" * 5000)) == 300


def test_half_an_emoji_in_the_page_itself_is_replaced():
    parsed = parse_page("<title>Hi \ud83d</title><p>Bake \ud83d", BASE)
    assert (parsed.title, parsed.text) == ("Hi ?", "Bake ?")


@pytest.mark.parametrize(
    ("prep", "cook", "minutes"),
    [("P60D", "P60D", None), ("P30D", "P30D", 86_400), ("PT5M", None, 5), (None, None, None)],
)
def test_prep_plus_cook_obeys_the_same_limit_as_one_duration(prep, cook, minutes):
    assert with_recipe(prepTime=prep, cookTime=cook).recipe.total_minutes == minutes


@pytest.mark.parametrize(
    ("value", "minutes"),
    [
        ("PT1H30M", 90),
        ("PT90M", 90),
        ("P1DT2H", 1560),
        ("P0Y0M0DT0H35M0.000S", 35),
        ("PT0.5H", 30),
        ("PT0M", None),
        ("PT", None),
        ("30 minutes", None),
        ("PT999999M", None),
        (None, None),
    ],
)
def test_durations(value, minutes):
    assert parse_minutes(value) == minutes


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (4, ("4", 4)),
        ("Serves 4-6", ("Serves 4-6", 4)),
        ({"@type": "QuantitativeValue", "value": 8, "unitText": "rolls"}, ("8 rolls", 8)),
        ("a dozen", ("a dozen", None)),
        (None, (None, None)),
    ],
)
def test_yields(value, expected):
    assert parse_yield(value) == expected
