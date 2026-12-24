"""The SPA fallback serves only files from the built frontend."""

from pathlib import Path

import pytest

from app.main import static_file


@pytest.fixture
def site(tmp_path: Path) -> Path:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html></html>")
    (static / "manifest.webmanifest").write_text("{}")
    (static / "assets" / "app.js").write_text("")
    (tmp_path / "other").mkdir()
    (tmp_path / "other" / "file.txt").write_text("not part of the site")
    return static


def test_real_files_are_served(site):
    assert static_file(site, "manifest.webmanifest") == (site / "manifest.webmanifest").resolve()
    assert static_file(site, "assets/app.js") == (site / "assets" / "app.js").resolve()


@pytest.mark.parametrize(
    "path",
    [
        "../other/file.txt",
        "assets/../../other/file.txt",
        "%s/other/file.txt",  # filled in below with the absolute tmp path
        "",
        "assets",  # a directory, not a file
        "nope.js",
        "bad\x00name",
    ],
)
def test_only_files_inside_the_site(site, path):
    if path.startswith("%s"):
        path = path % site.parent
    assert static_file(site, path) is None


def test_a_symlink_out_of_the_site_is_refused(site):
    (site / "link").symlink_to(site.parent / "other" / "file.txt")
    assert static_file(site, "link") is None


def test_unknown_paths_get_index(client):
    """Through the app, when a built frontend is present."""
    from app import main

    if main.STATIC_DIR is None:
        pytest.skip("no built frontend in this checkout")
    for url in ("/no/such/page", "/../other/file.txt"):
        r = client.get(url)
        assert r.status_code == 200
        assert "text/html" in r.headers["content-type"], url
