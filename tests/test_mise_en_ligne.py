"""Protections nécessaires en ligne : téléchargements bornés, droits de l'API, réponses et secrets."""

import asyncio
import base64
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import zipfile
from datetime import date, datetime, timezone
from html.parser import HTMLParser

import asyncpg
import fakeredis
import httpx
import pytest

from backend import db, main
from backend.collector import short_error
from backend.download import MAX_ZIP_FILES, TooLarge, download, https_only, open_zip
from backend.tam import TamClient
from tests.test_db import pg_url, run_with_pool  # noqa: F401  (pg_url est une fixture)

URL = "https://source.test/fichier"
PASSWORD = "MotDePasseDeTest0123456789"


def fetch(handler, *, hooks=(), **kwargs):
    async def scenario():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handler),
            follow_redirects=True,
            event_hooks={"request": list(hooks)},
        ) as client:
            return await download(client, URL, **kwargs)

    return asyncio.run(scenario())


# Téléchargements


def test_download_returns_the_body_up_to_the_limit():
    response, body = fetch(lambda _: httpx.Response(200, content=b"x" * 1000), max_bytes=1000)
    assert response.status_code == 200 and body == b"x" * 1000
    with pytest.raises(TooLarge):
        fetch(lambda _: httpx.Response(200, content=b"x" * 1001), max_bytes=1000)


def test_download_limits_the_size_once_decompressed():
    bomb = gzip.compress(bytes(5_000_000))
    assert len(bomb) < 10_000
    with pytest.raises(TooLarge):
        fetch(
            lambda _: httpx.Response(200, content=bomb, headers={"Content-Encoding": "gzip"}),
            max_bytes=1_000_000,
        )


def test_download_stops_a_source_that_never_ends():
    async def drip():
        while True:
            yield b"x"
            await asyncio.sleep(0.01)

    with pytest.raises(TimeoutError) as error:
        fetch(lambda _: httpx.Response(200, content=drip()), total_s=0.1)
    assert short_error(error.value) == "Délai dépassé"


def test_download_ignores_the_body_of_an_error():
    written = []
    response, body = fetch(
        lambda _: httpx.Response(500, content=b"x" * 5000), max_bytes=10, write=written.append
    )
    assert (response.status_code, body, written) == (500, b"", [])


@pytest.mark.parametrize("target", ["http://source.test/", "http://redis:6379/", "http://169.254.169.254/"])
def test_a_redirect_cannot_reach_an_internal_service(target):
    asked = []

    def handler(request):
        asked.append(str(request.url))
        return httpx.Response(302, headers={"Location": target})

    with pytest.raises(httpx.UnsupportedProtocol):
        fetch(handler, hooks=[https_only])
    assert asked == [URL]


def test_a_huge_tam_feed_does_not_block_the_next_call():
    async def scenario():
        bodies = [b"x" * 2000, b"ok"]
        transport = httpx.MockTransport(lambda _: httpx.Response(200, content=bodies.pop(0)))
        async with httpx.AsyncClient(transport=transport) as client:
            tam = TamClient(client)
            with pytest.raises(TooLarge):
                await tam.fetch(URL, max_bytes=1000)
            assert tam.last_modified(URL) is None
            assert await tam.fetch(URL, max_bytes=1000) == b"ok"

    asyncio.run(scenario())


def make_zip(files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files:
            archive.writestr(name, content)
    return buffer.getvalue()


def test_open_zip_refuses_oversized_archives(monkeypatch):
    monkeypatch.setattr("backend.download.MAX_ZIP_BYTES", 1000)
    with open_zip(make_zip([("a", bytes(500)), ("b", bytes(500))])) as archive:
        assert archive.read("a") == bytes(500)
    with pytest.raises(TooLarge):
        open_zip(make_zip([("a", bytes(501)), ("b", bytes(500))]))
    with pytest.raises(TooLarge):
        open_zip(make_zip([(str(i), b"") for i in range(MAX_ZIP_FILES + 1)]))


# Réponses de l'API


def with_client(scenario, load_document=None, monkeypatch=None):
    if load_document:
        monkeypatch.setattr(db, "load_document", load_document)

    async def runner():
        clock = [1000.0]
        app = main.create_app(
            pool=object(),
            redis=fakeredis.FakeAsyncRedis(decode_responses=True),
            monotonic=lambda: clock[0],
        )
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            await scenario(client, clock)

    asyncio.run(runner())


def test_a_document_is_read_and_compressed_once_for_everyone(monkeypatch):
    reads, compressed = [], []
    body = [b'{"stops": [' + b"1, " * 5000 + b"1]}"]
    real_compress = gzip.compress

    async def load(_pool, name):
        reads.append(name)
        await asyncio.sleep(0.01)
        return body[0], None, None

    def compress(data, *args, **kwargs):
        compressed.append(len(data))
        return real_compress(data, *args, **kwargs)

    monkeypatch.setattr(main.gzip, "compress", compress)

    async def scenario(client, clock):
        answers = await asyncio.gather(*(client.get("/api/network") for _ in range(30)))
        assert {a.status_code for a in answers} == {200} and answers[0].content == body[0]
        assert answers[0].headers["content-encoding"] == "gzip"
        assert reads == ["network"] and len(compressed) == 1

        plain = await client.get("/api/network", headers={"Accept-Encoding": "identity"})
        assert plain.content == body[0] and "content-encoding" not in plain.headers

        tag = answers[0].headers["etag"]
        known = await client.get("/api/network", headers={"If-None-Match": f'"autre", {tag}'})
        assert known.status_code == 304 and known.content == b""

        clock[0] += main.DOC_CACHE_S  # relu, mais identique : pas recompressé
        assert (await client.get("/api/network")).headers["etag"] == tag
        assert len(reads) == 2 and len(compressed) == 1

        body[0] = b'{"stops": []}'
        clock[0] += main.DOC_CACHE_S
        changed = await client.get("/api/network", headers={"If-None-Match": tag})
        assert changed.status_code == 200 and changed.content == body[0]

    with_client(scenario, load, monkeypatch)


def test_a_database_failure_is_tried_once_and_the_old_copy_still_serves(monkeypatch):
    reads, down = [], [True]

    async def load(_pool, name):
        reads.append(name)
        await asyncio.sleep(0.01)
        if down[0]:
            raise OSError("base injoignable")
        return b'{"stops": []}', None, None

    async def scenario(client, clock):
        async def statuses():
            answers = await asyncio.gather(*(client.get("/api/network") for _ in range(30)))
            return {a.status_code for a in answers}

        assert await statuses() == {503} and len(reads) == 1
        down[0] = False
        clock[0] += main.DOC_RETRY_S
        assert await statuses() == {200} and len(reads) == 2
        down[0] = True
        clock[0] += main.DOC_CACHE_S
        assert await statuses() == {200} and len(reads) == 3
        clock[0] += main.DOC_RETRY_S
        assert await statuses() == {200} and len(reads) == 4

    with_client(scenario, load, monkeypatch)


def test_every_response_carries_the_browser_protections():
    async def scenario(client, _clock):
        for path, status in [("/", 200), ("/api/health", 200), ("/absent", 404), ("/api/vehicles", 503)]:
            response = await client.get(path)
            assert response.status_code == status, path
            assert "default-src 'none'" in response.headers["content-security-policy"]
            assert response.headers["x-content-type-options"] == "nosniff"
            assert response.headers["x-frame-options"] == "DENY"
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert (await client.get(path)).status_code == 404, path

    with_client(scenario)


class PageScripts(HTMLParser):
    """Second avis sur les scripts intégrés, sans l'expression régulière du serveur."""

    def __init__(self, page):
        super().__init__()
        self.inside, self.inline, self.handlers = False, [], []
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        self.inside = tag == "script" and "src" not in dict(attrs)
        self.handlers += [name for name, _ in attrs if name.startswith("on")]

    def handle_endtag(self, _tag):
        self.inside = False

    def handle_data(self, data):
        if self.inside:
            self.inline.append(data)


def test_the_policy_allows_every_script_of_our_pages_and_no_other():
    expected = set()
    for page in (main.ROOT / "web").glob("**/index.html"):
        scripts = PageScripts(page.read_text(encoding="utf-8"))
        assert not scripts.handlers, f"{page} : la politique bloque les attributs on…"
        expected |= {base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() for s in scripts.inline}
    script_src = next(p for p in main.content_policy().split("; ") if p.startswith("script-src"))
    assert len(expected) >= 2
    assert set(re.findall(r"'sha256-([^']+)'", script_src)) == expected
    assert "unsafe" not in script_src


def test_the_policy_knows_scripts_with_attributes(tmp_path):
    (tmp_path / "index.html").write_text('<script type="importmap">{\n}</script><script src="a.js"></script>')
    script_src = next(p for p in main.content_policy(tmp_path).split("; ") if p.startswith("script-src"))
    assert script_src.count("sha256-") == 1


def test_sw_fingerprint_tracks_web_files_and_ignores_tiles(tmp_path, monkeypatch):
    (tmp_path / "sw.js").write_text("const CACHE = 'mtp-__VERSION__';\n", encoding="utf-8")
    (tmp_path / "index.html").write_text("<!doctype html><html></html>", encoding="utf-8")
    (tmp_path / "app.js").write_text("export const x = 1;\n", encoding="utf-8")
    tiles = tmp_path / "maquette" / "tiles"
    tiles.mkdir(parents=True)
    (tiles / "bloc.glb").write_bytes(b"tuile-initiale")

    v1 = main.web_version(tmp_path)
    assert v1 == main.web_version(tmp_path)

    # Modifier ou ajouter des fichiers dans maquette/tiles/ ne change rien et le dossier n'est jamais parcouru.
    (tiles / "bloc.glb").write_bytes(b"tuile-modifiee")
    (tiles / "autre.glb").write_bytes(b"nouvelle-tuile")
    visited = []
    real_walk = main.os.walk

    def spy_walk(top, *args, **kwargs):
        for root, dirs, files in real_walk(top, *args, **kwargs):
            visited.append(root)
            yield root, dirs, files

    monkeypatch.setattr(main.os, "walk", spy_walk)
    assert main.web_version(tmp_path) == v1
    assert not any(str(tiles) in str(p) for p in visited)

    # Modifier un vrai fichier statique change l'empreinte et le /sw.js servi.
    (tmp_path / "app.js").write_text("export const x = 2;\n", encoding="utf-8")
    v2 = main.web_version(tmp_path)
    assert v2 != v1
    assert f"mtp-{v2}".encode() in main.build_sw(tmp_path)
    assert b"__VERSION__" not in main.build_sw(tmp_path)


def test_sw_route_serves_versioned_script_with_no_cache():
    async def scenario(client, _clock):
        expected = f"mtp-{main.web_version()}"
        response = await client.get("/sw.js")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache"
        assert "javascript" in response.headers["content-type"]
        assert expected in response.text
        assert "__VERSION__" not in response.text

        head = await client.head("/sw.js")
        assert head.status_code == 200
        assert head.headers["cache-control"] == "no-cache"
        assert head.content == b""
        assert int(head.headers["content-length"]) == len(response.content)

    with_client(scenario)


# Compte de l'API


def test_the_api_account_only_reads_documents(pg_url, monkeypatch):  # noqa: F811
    # Un compte vaut pour tout le serveur PostgreSQL : ne pas toucher au vrai s'il existe.
    monkeypatch.setattr(db, "API_ROLE", "transports_api_essai")

    async def scenario(pool):
        await db.save_document(pool, "network", b"{}", None, datetime.now(timezone.utc))
        for _ in range(2):  # relancé à chaque démarrage
            await db.ensure_api_role(pool, PASSWORD + "'; --")
        async with pool.acquire() as conn:
            tables = [r[0] for r in await conn.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")]
            assert {"documents", "positions", "typical_delays", "excluded_days"} <= set(tables)
            await conn.execute(f"SET ROLE {db.API_ROLE}")
            try:
                # Le réglage « lecture seule » se lève par l'utilisateur : seuls les droits comptent.
                assert await conn.fetchval("SELECT count(*) FROM documents") == 1
                assert await conn.fetchval("SELECT count(*) FROM typical_delays") == 0
                allowed = {"documents", "typical_delays"}
                forbidden = [f'SELECT * FROM "{t}"' for t in tables if t not in allowed]
                forbidden += [
                    "DELETE FROM documents",
                    "UPDATE documents SET name = 'x'",
                    "DELETE FROM typical_delays",
                    "CREATE TABLE intrus (a int)",
                ]
                for query in forbidden:
                    with pytest.raises(asyncpg.InsufficientPrivilegeError):
                        await conn.execute(query)
            finally:
                await conn.execute("RESET ROLE")
            assert not await conn.fetchval(
                "SELECT rolsuper OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname = $1", db.API_ROLE
            )
            await conn.execute(f"DROP OWNED BY {db.API_ROLE}; DROP ROLE {db.API_ROLE}")
        with pytest.raises(ValueError):
            await db.ensure_api_role(pool, "court")

    run_with_pool(pg_url, scenario)


def test_the_dashboard_account_sees_statistics_but_no_row(pg_url, monkeypatch):  # noqa: F811
    monkeypatch.setattr(db, "MONITOR_ROLE", "transports_veille_essai")

    async def scenario(pool):
        await db.save_position_errors(pool, [(date(2026, 6, 15), "1", True, 4, 120, 20, 3, 0)])
        for _ in range(2):
            await db.ensure_monitor_role(pool, PASSWORD)
        async with pool.acquire() as conn:
            tables = [r[0] for r in await conn.fetch("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")]
            assert "position_errors" in tables
            conn_limit = await conn.fetchval(
                "SELECT rolconnlimit FROM pg_roles WHERE rolname = $1", db.MONITOR_ROLE
            )
            assert conn_limit >= 8
            await conn.execute(f"SET ROLE {db.MONITOR_ROLE}")
            try:
                assert await conn.fetchval("SELECT count(*) FROM pg_stat_user_tables WHERE schemaname = 'public'")
                assert await conn.fetchval("SELECT pg_database_size(current_database())") > 0
                assert await conn.fetchval("SELECT sum(points) FROM public.position_errors") == 4
                forbidden = [f'SELECT * FROM public."{t}"' for t in tables if t not in ("position_errors", "job_runs")]
                forbidden += [
                    "DELETE FROM public.documents",
                    "DELETE FROM public.job_runs",
                    "UPDATE public.jobs SET error = NULL",
                    "DELETE FROM public.position_errors",
                    "UPDATE public.position_errors SET points = 1",
                    "INSERT INTO public.position_errors VALUES ('2026-06-16', '1', true, 1, 0, 0, 1, 0)",
                ]
                for query in forbidden:
                    with pytest.raises(asyncpg.InsufficientPrivilegeError):
                        await conn.execute(query)
            finally:
                await conn.execute("RESET ROLE")
            assert not await conn.fetchval(
                "SELECT rolsuper OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname = $1",
                db.MONITOR_ROLE,
            )
            await conn.execute(f"DROP OWNED BY {db.MONITOR_ROLE}; DROP ROLE {db.MONITOR_ROLE}")
        with pytest.raises(ValueError):
            await db.ensure_monitor_role(pool, "court")

    run_with_pool(pg_url, scenario)


def _compose_prod_networks() -> tuple[dict[str, set[str]], dict[str, bool]]:
    """Extrait les réseaux de chaque service et les réseaux internes dans compose.prod.yaml."""
    lines = (main.ROOT / "compose.prod.yaml").read_text(encoding="utf-8").splitlines()
    section = None
    current = None
    service_nets: dict[str, set[str]] = {}
    internal_nets: dict[str, bool] = {}
    for raw in lines:
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0 and raw.endswith(":"):
            section = raw[:-1]
            current = None
            continue
        if indent == 2 and raw.strip().endswith(":"):
            current = raw.strip()[:-1]
            if section == "networks":
                internal_nets[current] = False
            continue
        if section == "services" and current and indent == 4:
            match = re.match(r"networks:\s*\[([^\]]+)\]", raw.strip())
            if match:
                service_nets[current] = {n.strip() for n in match.group(1).split(",") if n.strip()}
        elif section == "networks" and current and indent == 4 and raw.strip() == "internal: true":
            internal_nets[current] = True
    return service_nets, internal_nets


def test_grafana_is_isolated_from_donnees_and_provisioning_is_valid():
    service_nets, internal_nets = _compose_prod_networks()
    assert "donnees" not in service_nets["grafana"]
    shared = service_nets["grafana"] & service_nets["postgres"]
    assert shared == {"precision"}
    assert internal_nets["precision"] is True
    assert {svc for svc, nets in service_nets.items() if "precision" in nets} == {"postgres", "grafana"}
    assert "precision" not in service_nets["redis"]

    ds_text = (main.ROOT / "deploy" / "grafana" / "provisioning" / "datasources" / "postgres.yml").read_text(
        encoding="utf-8"
    )
    assert "uid: postgres" in ds_text
    assert "user: transports_veille" in ds_text
    assert "password: $VEILLE_PASSWORD" in ds_text
    assert "maxOpenConns: 3" in ds_text

    dashboard = json.loads(
        (main.ROOT / "deploy" / "grafana" / "provisioning" / "dashboards" / "precision.json").read_text(
            encoding="utf-8"
        )
    )
    assert dashboard["title"] == "Précision des positions"
    queries = [
        target["rawSql"]
        for panel in dashboard["panels"]
        for target in panel.get("targets", ())
        if "rawSql" in target
    ]
    assert len(queries) == 5
    for sql in queries:
        assert "position_errors" in sql
        assert "NULLIF(SUM(" in sql
        assert "AVG(" not in sql.upper()
        assert "line_id ~ '$vehicules'" in sql
    (choice,) = dashboard["templating"]["list"]
    trams, buses = (option["value"] for option in choice["options"])
    for line, pattern in [("1", trams), ("5", trams), ("A", trams), ("6", buses), ("10", buses), ("53", buses)]:
        assert re.search(pattern, line) and not re.search(buses if pattern == trams else trams, line)


# Mots de passe


@pytest.fixture
def project(tmp_path):
    (tmp_path / "deploy").mkdir()
    shutil.copy(main.ROOT / "deploy" / "secrets.sh", tmp_path / "deploy")
    return tmp_path


def make_secrets(project, *args):
    return subprocess.run(
        ["sh", "deploy/secrets.sh", *args], cwd=project, capture_output=True, text=True, timeout=30
    )


def read_env(project):
    lines = (project / ".env").read_text().splitlines()
    return dict(line.split("=", 1) for line in lines if "=" in line)


def test_secrets_are_created_once_and_never_shown(project):
    first = make_secrets(project, "transports.exemple.fr")
    assert first.returncode == 0, first.stderr
    env = read_env(project)
    passwords = [env[k] for k in ("POSTGRES_PASSWORD", "REDIS_PASSWORD", "API_PASSWORD")]
    assert len(set(passwords)) == 3 and all(re.fullmatch(r"[0-9a-f]{64}", p) for p in passwords)
    assert env["DOMAINE"] == "transports.exemple.fr"
    assert stat.S_IMODE((project / ".env").stat().st_mode) == 0o600
    assert stat.S_IMODE((project / "sauvegardes").stat().st_mode) == 0o700
    assert stat.S_IMODE((project / "surveillance" / "id_ed25519").stat().st_mode) == 0o600
    assert len(env["BESZEL_PASSWORD"]) == 32
    assert len(env["VEILLE_PASSWORD"]) == 64 and len(env["GRAFANA_PASSWORD"]) == 32
    passwords += [env[k] for k in ("BESZEL_PASSWORD", "VEILLE_PASSWORD", "GRAFANA_PASSWORD")]
    key = (project / "surveillance" / "id_ed25519").read_bytes()

    second = make_secrets(project, "transports.exemple.fr")
    assert (project / "surveillance" / "id_ed25519").read_bytes() == key
    assert read_env(project) == env
    assert not any(p in first.stdout + first.stderr + second.stdout + second.stderr for p in passwords)


def test_secrets_complete_an_existing_file(project):
    (project / ".env").write_text("REDIS_PASSWORD=\nPOSTGRES_PASSWORD=le-mien")  # sans fin de ligne
    assert make_secrets(project).returncode == 0
    env = read_env(project)
    assert env["POSTGRES_PASSWORD"] == "le-mien" and len(env["REDIS_PASSWORD"]) == 64
    assert "DOMAINE" not in env


def test_secrets_refuse_example_values_and_odd_domains(project):
    assert make_secrets(project, "x.fr; reboot").returncode != 0
    assert not (project / ".env").exists()
    shutil.copy(main.ROOT / ".env.example", project / ".env")
    assert make_secrets(project).returncode != 0


def test_the_local_refresh_refuses_the_server_and_odd_addresses(project):
    shutil.copy(main.ROOT / "deploy" / "rafraichir-local.sh", project / "deploy")

    def refresh(*args):
        env = {k: v for k, v in os.environ.items() if k != "COMPOSE_FILE"}
        return subprocess.run(
            ["sh", "deploy/rafraichir-local.sh", *args], cwd=project, env=env,
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30,
        )

    assert "Usage" in refresh().stderr
    assert "Adresse invalide" in refresh("-oProxyCommand=true").stderr
    (project / ".env").write_text("COMPOSE_FILE=compose.yaml:compose.prod.yaml\n")
    result = refresh("debian@exemple.fr")
    assert result.returncode == 1 and "site en ligne" in result.stderr
