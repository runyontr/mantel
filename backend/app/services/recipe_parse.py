"""Read a recipe out of a web page.

Nearly every recipe site publishes schema.org `Recipe` data as JSON-LD for search engines,
and that is all this reads: no per-site scraping. The shape is loose in practice (a list, an
@graph, a string where the spec has an object), and one plugin's broken block often sits next
to another's good one, so nothing here trusts a type and nothing raises on bad markup.
"""

import html
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from html.parser import HTMLParser
from itertools import islice
from urllib.parse import urljoin, urlsplit

MAX_TEXT_CHARS = 60_000
MAX_DEPTH = 12
MAX_ITEMS = 300
MAX_ITEM_CHARS = 5_000
MAX_MINUTES = 60 * 24 * 60  # 60 days: longer than any cure or ferment, short of nonsense

_BLOCK_TAGS = {
    "address", "article", "aside", "blockquote", "br", "dd", "div", "dt", "figcaption",
    "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol",
    "p", "pre", "section", "table", "td", "th", "tr", "ul",
}  # fmt: skip
_HIDDEN_TAGS = {"script", "style", "noscript", "template", "svg"}

# `[^<>]` rather than `[^>]`: a page of unclosed "<a<a<a" must not take quadratic time.
_BREAK = re.compile(r"</?(?:p|br|li|div|ol|ul|h[1-6])\b[^<>]*>", re.I)
_TAG = re.compile(r"</?[a-z][^<>]*>", re.I)
_NUMBERED = re.compile(r"^(?:step\s*)?\d{1,2}\s*[.):]\s*(?=\D)", re.I)
_DURATION = re.compile(
    r"^P(?:0+Y)?(?:0+M)?(?:(\d{1,4})W)?(?:(\d{1,4})D)?"
    r"(?:T(?:(\d{1,5}(?:\.\d{1,6})?)H)?(?:(\d{1,6}(?:\.\d{1,6})?)M)?"
    r"(?:(\d{1,8})(?:\.\d*)?S)?)?$",
    re.I,
)


@dataclass
class ParsedRecipe:
    title: str | None
    ingredients: list[str]
    steps: list[dict]  # {"section": str | None, "text": str}
    yield_text: str | None = None
    servings: int | None = None
    total_minutes: int | None = None
    image_url: str | None = None


@dataclass
class ParsedPage:
    recipe: ParsedRecipe | None
    canonical: str | None
    title: str | None
    site_name: str | None
    text: str


@dataclass
class _Found:
    blocks: list[str] = field(default_factory=list)
    canonical: str | None = None
    meta: dict[str, str] = field(default_factory=dict)
    title: str = ""
    text: list[str] = field(default_factory=list)


class _PageReader(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.found = _Found()
        self._json: list[str] | None = None
        self._hidden = 0
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        attr = {k: v or "" for k, v in attrs}
        if tag == "script" and "ld+json" in attr.get("type", "").lower():
            self._json = []
        if tag in _HIDDEN_TAGS:
            self._hidden += 1
        elif tag == "title" and not self._hidden:
            self._in_title = True
        elif tag == "link":
            if "canonical" in attr.get("rel", "").lower().split() and not self.found.canonical:
                self.found.canonical = attr.get("href", "").strip() or None
        elif tag == "meta":
            name = (attr.get("property") or attr.get("name") or "").lower()
            if name:
                self.found.meta.setdefault(name, attr.get("content", ""))
        elif tag in _BLOCK_TAGS:
            self.found.text.append("\n")

    def handle_endtag(self, tag):
        if tag == "script" and self._json is not None:
            self.found.blocks.append("".join(self._json))
            self._json = None
        if tag in _HIDDEN_TAGS:
            self._hidden = max(0, self._hidden - 1)
        elif tag == "title":
            self._in_title = False
        elif tag in _BLOCK_TAGS:
            self.found.text.append("\n")

    def handle_data(self, data):
        if self._json is not None:
            self._json.append(data)
        elif self._in_title:
            self.found.title += data
        elif not self._hidden:
            self.found.text.append(data)


def _storable(value: str) -> str:
    """JSON can hold half of an emoji ("\\ud83d"). Python accepts it, but it can be neither
    saved nor sent as UTF-8, so it becomes a question mark."""
    return value.encode("utf-8", "replace").decode("utf-8")


def _lines(value: str, limit: int | None = None) -> list[str]:
    """Text as shown to a reader: tags gone, entities decoded, one entry per line."""
    # Twice, because sites escape their escapes: "&amp;frac12;", "&lt;p&gt;".
    for _ in range(2):
        value = html.unescape(_TAG.sub("", _BREAK.sub("\n", value)))
    value = _storable(_TAG.sub("", _BREAK.sub("\n", value)))
    lines = (" ".join(line.split()) for line in value.splitlines())
    return [line[:MAX_ITEM_CHARS] for line in islice(filter(None, lines), limit)]


def _clean(value) -> str | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    if isinstance(value, list):
        value = next((v for v in value if isinstance(v, str)), None)
    if not isinstance(value, str):
        return None
    return " ".join(_lines(value))[:MAX_ITEM_CHARS] or None


def _as_list(value) -> list:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _types(node: dict) -> set[str]:
    """Bare lower-case names: "Recipe", "schema:Recipe" and "https://schema.org/Recipe" match."""
    return {
        re.split(r"[/:#]", t)[-1].lower() for t in _as_list(node.get("@type")) if isinstance(t, str)
    }


def _load(block: str):
    block = block.strip()
    block = re.sub(r"^(?:<!--|(?://)?\s*<!\[CDATA\[)", "", block)
    block = re.sub(r"(?:-->|(?://)?\s*\]\]>)$", "", block).strip().rstrip(";")
    try:
        # strict=False allows raw newlines inside strings, a very common mistake.
        return json.loads(block, strict=False)
    except (ValueError, RecursionError):
        return None


def _recipes(node, depth: int = 0) -> Iterator[dict]:
    if depth > MAX_DEPTH:
        return
    if isinstance(node, list):
        for child in node:
            yield from _recipes(child, depth + 1)
    elif isinstance(node, dict):
        if "recipe" in _types(node):
            yield node
        else:
            for child in node.values():
                if isinstance(child, (dict, list)):
                    yield from _recipes(child, depth + 1)


def _ingredients(node: dict) -> list[str]:
    raw = node.get("recipeIngredient") or node.get("ingredients")
    if isinstance(raw, str):
        return _lines(raw, MAX_ITEMS)
    out = []
    for item in _as_list(raw):
        text = _clean(item.get("name") or item.get("text") if isinstance(item, dict) else item)
        if text:
            out.append(text)
        if len(out) == MAX_ITEMS:
            break
    return out


def _string_steps(value: str) -> list[str]:
    lines = _lines(value, MAX_ITEMS)
    # The wall numbers the steps itself, so "1. Boil" would read "Step 1: 1. Boil".
    if len(lines) > 1 and all(_NUMBERED.match(line) for line in lines):
        lines = [_NUMBERED.sub("", line) for line in lines]
    return lines


def _steps(node, section: str | None = None, depth: int = 0) -> Iterator[dict]:
    if depth > MAX_DEPTH:
        return
    if isinstance(node, str):
        for line in _string_steps(node):
            yield {"section": section, "text": line}
    elif isinstance(node, list):
        for child in node:
            yield from _steps(child, section, depth + 1)
    elif isinstance(node, dict):
        children = node.get("itemListElement") or node.get("steps")
        if "howtosection" in _types(node):
            yield from _steps(children, _clean(node.get("name")) or section, depth + 1)
            return
        # `name` is usually the first words of `text`, so it only stands in for a missing one.
        text = _clean(node.get("text"))
        if text:
            yield {"section": section, "text": text}
        elif children:
            yield from _steps(children, section, depth + 1)
        elif isinstance(node.get("item"), (dict, str)):
            yield from _steps(node["item"], section, depth + 1)
        elif name := _clean(node.get("name")):
            yield {"section": section, "text": name}


def parse_yield(value) -> tuple[str | None, int | None]:
    """(as written, servings). Sites often send ["4", "4 servings"]: keep the wordier one."""
    texts = []
    for item in _as_list(value):
        if isinstance(item, dict):
            amount, unit = _clean(item.get("value")), _clean(item.get("unitText"))
            item = " ".join(p for p in (amount, unit) if p)
        if text := _clean(item):
            texts.append(text[:200])
    if not texts:
        return None, None
    best = max(texts, key=len)
    for text in (best, *texts):
        if m := re.search(r"\d+", text):
            count = int(m[0][:6])
            return best, count if 1 <= count <= 1000 else None
    return best, None


def parse_minutes(value) -> int | None:
    """ISO-8601 duration ("PT1H30M") as whole minutes; None for zero, junk or plain words."""
    m = _DURATION.match(value.strip()) if isinstance(value, str) else None
    if not m:
        return None
    weeks, days, hours, minutes, seconds = (float(g or 0) for g in m.groups())
    total = round(((weeks * 7 + days) * 24 + hours) * 60 + minutes + seconds / 60)
    return total if 0 < total <= MAX_MINUTES else None


def _image(value, base_url: str) -> str | None:
    for item in _as_list(value):
        if isinstance(item, dict):
            item = item.get("url") or item.get("contentUrl")
            item = item[0] if isinstance(item, list) and item else item
        if isinstance(item, str) and (url := _absolute(item, base_url)):
            return url
    return None


def _absolute(link: str | None, base_url: str) -> str | None:
    if not link or not link.strip():
        return None
    try:
        url = urljoin(base_url, _storable(html.unescape(link.strip())))
        return url if urlsplit(url).scheme in ("http", "https") else None
    except ValueError:
        return None


def _build(node: dict, base_url: str) -> ParsedRecipe | None:
    ingredients = _ingredients(node)
    steps = list(islice(_steps(node.get("recipeInstructions")), MAX_ITEMS))
    if not ingredients or not steps:
        return None
    yield_text, servings = parse_yield(node.get("recipeYield") or node.get("yield"))
    minutes = parse_minutes(node.get("totalTime"))
    if minutes is None:
        parts = [parse_minutes(node.get(k)) for k in ("prepTime", "cookTime")]
        total = sum(p for p in parts if p)
        minutes = total if 0 < total <= MAX_MINUTES else None
    return ParsedRecipe(
        title=_clean(node.get("name")),
        ingredients=ingredients,
        steps=steps,
        yield_text=yield_text,
        servings=servings,
        total_minutes=minutes,
        image_url=_image(node.get("image"), base_url),
    )


def parse_page(page: str, base_url: str) -> ParsedPage:
    """The first Recipe on the page that has both ingredients and steps, plus what is needed
    to show something useful when there isn't one."""
    reader = _PageReader()
    try:
        reader.feed(page)
        reader.close()
    except Exception:  # noqa: BLE001 -- html.parser gives up on some markup; keep what it read
        pass
    found = reader.found

    recipe = None
    for block in found.blocks:
        recipe = next(filter(None, (_build(n, base_url) for n in _recipes(_load(block)))), None)
        if recipe:
            break

    lines = (" ".join(line.split()) for line in "".join(found.text).splitlines())
    return ParsedPage(
        recipe=recipe,
        canonical=_absolute(found.canonical, base_url),
        title=_clean(found.meta.get("og:title")) or _clean(found.title),
        site_name=_clean(found.meta.get("og:site_name")),
        text=_storable("\n".join(line for line in lines if line)[:MAX_TEXT_CHARS]),
    )
