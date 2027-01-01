"""Ce qui existe dans le code est cité dans la documentation."""

import re
from pathlib import Path

from backend import live
from backend.main import app

ROOT = Path(__file__).resolve().parent.parent


def missing(names, page: str) -> list[str]:
    """Noms absents de la page, où ils sont attendus entre accents graves."""
    text = (ROOT / "docs" / page).read_text(encoding="utf-8")
    return sorted(name for name in names if f"`{name}`" not in text)


def test_every_api_route_is_documented():
    routes = {r.path for r in app.routes if r.path.startswith("/api/")}
    assert routes
    assert missing(routes, "api.md") == []


def test_every_table_is_documented():
    sql = "\n".join(p.read_text(encoding="utf-8") for p in (ROOT / "migrations").glob("*.sql"))
    tables = set(re.findall(r"^CREATE TABLE (?:IF NOT EXISTS )?(\w+)", sql, re.M | re.I))
    assert tables
    assert missing(tables, "donnees.md") == []


def test_every_redis_key_is_documented():
    assert missing({*live.TTLS, live.PAUSE_KEY, live.STATUS_KEY}, "donnees.md") == []


def test_every_backend_file_is_documented():
    files = {f"backend/{p.name}" for p in (ROOT / "backend").glob("*.py") if p.name != "__init__.py"}
    assert files
    assert missing(files, "architecture.md") == []


def test_readme_and_site_link_every_page():
    pages = {p.name for p in (ROOT / "docs").glob("*.md")} - {"index.md"}
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    menu = (ROOT / "zensical.toml").read_text(encoding="utf-8")
    assert [p for p in sorted(pages) if f"(docs/{p})" not in readme or f'"{p}"' not in menu] == []
