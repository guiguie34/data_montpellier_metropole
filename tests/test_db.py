import asyncio
import os
import subprocess
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone

import asyncpg
import pytest

from backend import db

UTC = timezone.utc


@pytest.fixture(scope="module")
def pg_url():
    """Démarre un PostgreSQL embarqué (pgserver), ou utilise TEST_DATABASE_URL."""
    external = os.environ.get("TEST_DATABASE_URL")
    if external:
        # Ces tests effacent tout le schéma : jamais sur une vraie base.
        if not external.split("?")[0].endswith("_test"):
            pytest.fail("TEST_DATABASE_URL doit désigner une base dont le nom finit par _test")
        yield external
        return
    import pgserver

    with tempfile.TemporaryDirectory(prefix="pgtest_") as tmp:
        with pgserver.get_server(tmp) as server:
            yield server.get_uri()


async def _reset_schema(url: str) -> asyncpg.Pool:
    pool = await db.connect(url)
    async with pool.acquire() as conn:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    return pool


def run_with_pool(pg_url: str, scenario, *, migrate: bool = True):
    async def runner():
        pool = await _reset_schema(pg_url)
        try:
            if migrate:
                await db.migrate(pool)
            return await asyncio.wait_for(scenario(pool), timeout=30.0)
        finally:
            await db.close_pool(pool, timeout=2.0)

    return asyncio.run(runner())


def test_migrate_applies_once_and_is_idempotent(pg_url, tmp_path):
    async def scenario(pool):
        first = await db.migrate(pool)
        assert first == ["001_initial.sql"]
        assert await db.migrate(pool) == []

        tables = {
            row["tablename"]
            for row in await pool.fetch(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
            )
        }
        assert {
            "lines",
            "stops",
            "trips",
            "passages",
            "positions",
            "alerts",
            "documents",
            "job_runs",
            "schema_migrations",
        } <= tables

        # Ajoute une seconde migration dans un dossier dédié pour vérifier l'ordre.
        (tmp_path / "001_initial.sql").write_text("-- déjà appliquée\n", encoding="utf-8")
        (tmp_path / "002_extra.sql").write_text(
            "CREATE TABLE extra_check (id int PRIMARY KEY);\n", encoding="utf-8"
        )
        assert await db.migrate(pool, migrations_dir=tmp_path) == ["002_extra.sql"]
        assert await db.migrate(pool, migrations_dir=tmp_path) == []

    run_with_pool(pg_url, scenario, migrate=False)


def test_cli_migrate_uses_database_url(pg_url):
    async def reset():
        pool = await _reset_schema(pg_url)
        await pool.close()

    asyncio.run(reset())
    env = {**os.environ, "DATABASE_URL": pg_url}
    first = subprocess.run(
        [sys.executable, "-m", "backend.db", "migrate"],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "001_initial.sql" in first.stdout

    second = subprocess.run(
        [sys.executable, "-m", "backend.db", "migrate"],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "déjà à jour" in second.stdout


def test_ensure_partitions_across_month_and_year_boundaries(pg_url):
    async def scenario(pool):
        # Passage d'année : veille, jour et lendemain couvrent déc. 2026 et janv. 2027.
        await db.ensure_partitions(pool, date(2026, 12, 31))
        await db.ensure_partitions(pool, date(2026, 12, 31))  # idempotent

        # Passage de mois en année non bissextile : 28 fév. -> 1er mars.
        await db.ensure_partitions(pool, date(2026, 3, 1))

        tables = {
            row["relname"]
            for row in await pool.fetch(
                """
                SELECT c.relname
                FROM pg_inherits i
                JOIN pg_class c ON c.oid = i.inhrelid
                JOIN pg_class p ON p.oid = i.inhparent
                WHERE p.relname IN ('positions', 'passages')
                """
            )
        }
        assert {
            "positions_2026_12_30",
            "positions_2026_12_31",
            "positions_2027_01_01",
            "passages_2026_12",
            "passages_2027_01",
            "positions_2026_02_28",
            "positions_2026_03_01",
            "positions_2026_03_02",
            "passages_2026_02",
            "passages_2026_03",
        } <= tables

        # Vérifie qu'on peut bien écrire de part et d'autre de minuit UTC au Nouvel An.
        await db.save_positions(
            pool,
            [
                (datetime(2026, 12, 31, 23, 59, 50, tzinfo=UTC), "2001", "T1", "1", 43.6, 3.88, 90, 5.0),
                (datetime(2027, 1, 1, 0, 0, 10, tzinfo=UTC), "2001", "T1", "1", 43.61, 3.89, 95, 6.0),
            ],
        )
        await db.save_passages(
            pool,
            [
                (date(2026, 12, 31), "T1", "S1", datetime(2026, 12, 31, 23, 55, tzinfo=UTC), None, False),
                (date(2027, 1, 1), "T2", "S1", datetime(2027, 1, 1, 0, 5, tzinfo=UTC), None, False),
            ],
        )
        assert await pool.fetchval("SELECT count(*) FROM positions") == 2
        assert await pool.fetchval("SELECT count(*) FROM passages") == 2

    run_with_pool(pg_url, scenario)


def test_save_network_upserts_without_deleting(pg_url):
    async def scenario(pool):
        await db.save_network(pool, [], [])
        await db.save_network(
            pool,
            [
                ("1", "1", "Mosson - Odysseum", "tram", "#005CA9", "#FFFFFF"),
                ("2", "2", "Jacou - Sabines", "tram", "#EE7F00", "#FFFFFF"),
            ],
            [
                ("s1", "Comédie", "st1", 43.6085, 3.8795),
                ("s2", "Gare", "st2", 43.6047, 3.8806),
            ],
        )
        # Mise à jour d'une seule ligne et d'un seul arrêt : les autres restent.
        await db.save_network(
            pool,
            [("1", "1", "Mosson - Sud de France", "tram", "#005CA9", "#FFFFFF")],
            [("s1", "Place de la Comédie", "st1", 43.6086, 3.8796)],
        )
        lines = {r["id"]: dict(r) for r in await pool.fetch("SELECT * FROM lines")}
        stops = {r["id"]: dict(r) for r in await pool.fetch("SELECT * FROM stops")}
        assert set(lines) == {"1", "2"}
        assert lines["1"]["long_name"] == "Mosson - Sud de France"
        assert set(stops) == {"s1", "s2"}
        assert stops["s1"]["name"] == "Place de la Comédie"

    run_with_pool(pg_url, scenario)


def test_save_trips_keeps_known_vehicle_and_earliest_first_seen(pg_url):
    async def scenario(pool):
        await db.save_network(pool, [("1", "1", "Ligne 1", "tram", "#005CA9", "#FFFFFF")], [])
        await db.save_trips(pool, [])

        day = date(2026, 6, 15)
        t1 = datetime(2026, 6, 15, 7, 55, tzinfo=UTC)
        t2 = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)
        t3 = datetime(2026, 6, 15, 8, 5, tzinfo=UTC)

        await db.save_trips(pool, [(day, "T1", "1", "Odysseum", "2001", t2, False)])
        # NULL ne doit écraser ni vehicle_id ni first_seen ; canceled prend la dernière valeur.
        await db.save_trips(pool, [(day, "T1", "1", None, None, None, True)])
        row = await pool.fetchrow("SELECT * FROM trips WHERE trip_id = 'T1'")
        assert row["vehicle_id"] == "2001"
        assert row["first_seen"] == t2
        assert row["headsign"] == "Odysseum"
        assert row["canceled"] is True

        # Une date plus récente ne remplace pas first_seen ; canceled repasse à False.
        await db.save_trips(pool, [(day, "T1", "1", "Odysseum", "2001", t3, False)])
        row = await pool.fetchrow("SELECT * FROM trips WHERE trip_id = 'T1'")
        assert row["first_seen"] == t2
        assert row["canceled"] is False

        # Une date plus ancienne est retenue, et un vehicle_id non NULL met à jour.
        await db.save_trips(pool, [(day, "T1", "1", "Odysseum", "2002", t1, False)])
        row = await pool.fetchrow("SELECT * FROM trips WHERE trip_id = 'T1'")
        assert row["first_seen"] == t1
        assert row["vehicle_id"] == "2002"

        # Une course créée avec first_seen=NULL adopte ensuite la première date connue.
        await db.save_trips(pool, [(day, "T2", "1", "Mosson", None, None, False)])
        await db.save_trips(pool, [(day, "T2", "1", "Mosson", "2010", t2, False)])
        row2 = await pool.fetchrow("SELECT * FROM trips WHERE trip_id = 'T2'")
        assert row2["vehicle_id"] == "2010"
        assert row2["first_seen"] == t2

    run_with_pool(pg_url, scenario)


def test_save_passages_positions_alerts_and_documents(pg_url):
    async def scenario(pool):
        day = date(2026, 6, 15)
        await db.ensure_partitions(pool, day)

        # Listes vides sans effet.
        await db.save_passages(pool, [])
        await db.save_positions(pool, [])
        await db.save_alerts(pool, [], datetime(2026, 6, 15, 8, 0, tzinfo=UTC))

        # Passages : upsert de la dernière valeur.
        planned = datetime(2026, 6, 15, 8, 10, tzinfo=UTC)
        est1 = datetime(2026, 6, 15, 8, 11, tzinfo=UTC)
        est2 = datetime(2026, 6, 15, 8, 13, tzinfo=UTC)
        await db.save_passages(pool, [(day, "T1", "S1", planned, est1, False)])
        await db.save_passages(pool, [(day, "T1", "S1", planned, est2, True)])
        p = await pool.fetchrow("SELECT * FROM passages WHERE trip_id = 'T1' AND stop_id = 'S1'")
        assert p["estimated_at"] == est2
        assert p["skipped"] is True

        # Positions : lot de 300 points + doublon ignoré (ON CONFLICT DO NOTHING).
        base = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)
        batch = [
            (base + timedelta(seconds=i), f"V{i % 50}", "T1", "1", 43.6 + i * 1e-5, 3.88, 90, 5.5)
            for i in range(300)
        ]
        await db.save_positions(pool, batch)
        await db.save_positions(pool, [(base, "V0", "T1", "1", 99.0, 99.0, 0, 0.0)])
        assert await pool.fetchval("SELECT count(*) FROM positions") == 300
        lat = await pool.fetchval(
            "SELECT lat FROM positions WHERE vehicle_id = 'V0' AND seen_at = $1", base
        )
        assert lat == pytest.approx(43.6)

        # Alertes : first_seen conservé, last_seen mis à jour.
        t1 = datetime(2026, 6, 15, 8, 0, tzinfo=UTC)
        t2 = datetime(2026, 6, 15, 9, 0, tzinfo=UTC)
        await db.save_alerts(pool, [("A1", "Travaux", ["1", "2"], t1, None)], t1)
        await db.save_alerts(pool, [("A1", "Travaux prolongés", ["1"], t1, t2)], t2)
        alert = await pool.fetchrow("SELECT * FROM alerts WHERE id = 'A1'")
        assert alert["body"] == "Travaux prolongés"
        assert alert["line_ids"] == ["1"]
        assert alert["first_seen"] == t1
        assert alert["last_seen"] == t2

        # Documents : absent -> None, puis écriture et relecture.
        assert await db.load_document(pool, "gtfs.zip") is None
        await db.save_document(pool, "gtfs.zip", b"PK\x03\x04v1", "Mon, 15 Jun 2026 08:00:00 GMT", t1)
        assert await db.load_document(pool, "gtfs.zip") == (b"PK\x03\x04v1", "Mon, 15 Jun 2026 08:00:00 GMT")
        await db.save_document(pool, "gtfs.zip", b"PK\x03\x04v2", None, t2)
        assert await db.load_document(pool, "gtfs.zip") == (b"PK\x03\x04v2", None)

    run_with_pool(pg_url, scenario)


def test_purge_drops_old_positions_and_runs_but_spares_passages_and_trips(pg_url):
    async def scenario(pool):
        today = date(2026, 6, 20)
        old_day = today - timedelta(days=20)      # 2026-05-31 (< cutoff 2026-06-06)
        cutoff_day = today - timedelta(days=14)   # 2026-06-06 (conservé)

        await db.ensure_partitions(pool, old_day)
        await db.ensure_partitions(pool, cutoff_day)
        await db.ensure_partitions(pool, today)

        await db.save_network(pool, [("1", "1", "Ligne 1", "tram", "#005CA9", "#FFFFFF")], [])
        await db.save_trips(
            pool,
            [
                (old_day, "T_OLD", "1", "Gare", "2001", datetime(2026, 5, 31, 8, 0, tzinfo=UTC), False),
                (today, "T_NEW", "1", "Gare", "2001", datetime(2026, 6, 20, 8, 0, tzinfo=UTC), False),
            ],
        )
        await db.save_passages(
            pool,
            [
                (old_day, "T_OLD", "S1", datetime(2026, 5, 31, 8, 5, tzinfo=UTC), None, False),
                (today, "T_NEW", "S1", datetime(2026, 6, 20, 8, 5, tzinfo=UTC), None, False),
            ],
        )
        await db.save_positions(
            pool,
            [
                (datetime(2026, 5, 31, 12, 0, tzinfo=UTC), "2001", "T_OLD", "1", 43.6, 3.88, None, None),
                (datetime(2026, 6, 6, 12, 0, tzinfo=UTC), "2001", "T_CUT", "1", 43.6, 3.88, None, None),
                (datetime(2026, 6, 20, 12, 0, tzinfo=UTC), "2001", "T_NEW", "1", 43.6, 3.88, None, None),
            ],
        )

        old_run = datetime(2026, 5, 1, 10, 0, tzinfo=UTC)
        new_run = datetime(2026, 6, 19, 10, 0, tzinfo=UTC)
        await db.record_run(pool, "vehicles", old_run, old_run, True)
        await db.record_run(pool, "vehicles", new_run, new_run, False, "timeout")

        await db.purge(pool, today, positions_days=14, runs_days=30)

        pos_parts = {
            r["relname"]
            for r in await pool.fetch(
                """
                SELECT c.relname FROM pg_inherits i
                JOIN pg_class c ON c.oid = i.inhrelid
                JOIN pg_class p ON p.oid = i.inhparent
                WHERE p.relname = 'positions'
                """
            )
        }
        assert "positions_2026_05_31" not in pos_parts
        assert "positions_2026_06_06" in pos_parts
        assert "positions_2026_06_20" in pos_parts
        assert await pool.fetchval("SELECT count(*) FROM positions") == 2

        # passages et trips ne sont JAMAIS touchés par purge.
        assert await pool.fetchval("SELECT count(*) FROM passages") == 2
        assert await pool.fetchval("SELECT count(*) FROM trips") == 2

        runs = await pool.fetch("SELECT job, ok, error FROM job_runs")
        assert [(r["job"], r["ok"], r["error"]) for r in runs] == [("vehicles", False, "timeout")]

    run_with_pool(pg_url, scenario)


def test_collector_lock_rejects_second_collector_and_releases(pg_url):
    async def scenario(pool):
        other = await db.connect(pg_url)
        try:
            async with db.collector_lock(pool) as first:
                assert first is True
                async with db.collector_lock(other) as second:
                    assert second is False
                # Même sur le même pool, une autre connexion est refusée sans attente.
                async with db.collector_lock(pool) as same_pool_second:
                    assert same_pool_second is False

            # Libéré à la sortie du contexte.
            async with db.collector_lock(other) as after:
                assert after is True

            # Simule une mort brutale : la fermeture de session libère le verrou côté PostgreSQL.
            dying = await asyncpg.connect(pg_url)
            assert await dying.fetchval("SELECT pg_try_advisory_lock($1)", db.COLLECTOR_LOCK) is True
            async with db.collector_lock(pool) as blocked:
                assert blocked is False
            dying.terminate()
            async with db.collector_lock(pool) as recovered:
                assert recovered is True

            # Vérification d'un CollectorLock dédié : tenu, puis perdu si session tuée et reprise ailleurs.
            lock1 = db.CollectorLock(pool)
            lock2 = db.CollectorLock(other)
            try:
                assert await lock1.acquire() is True
                assert await lock1.verify() == "held"
                # Simule la mort de la connexion du premier collecteur et prise par le second.
                lock1._conn.terminate()
                assert await lock2.acquire() is True
                assert await lock1.verify() == "lost"
                await lock2.release()
                # Une fois libéré, le premier peut reprendre le verrou.
                assert await lock1.verify() == "held"
            finally:
                await lock1.release()
                await lock2.release()
        finally:
            await other.close()

    run_with_pool(pg_url, scenario)


def test_planned_trips_never_erase_what_the_live_feed_taught(pg_url):
    """La mise à jour des horaires, à 4 h, concerne encore les courses de la veille."""

    async def scenario(pool):
        await db.save_network(pool, [("1", "1", "Ligne 1", "tram", "#005CA9", "#FFFFFF")], [])
        day = date(2026, 6, 15)
        planned = [(day, trip, "1", "Odysseum", None, None, False) for trip in ("T1", "T2")]
        await db.save_planned_trips(pool, [])
        await db.save_planned_trips(pool, planned[:1])
        await db.save_trips(pool, [(day, "T1", "1", "Odysseum", None, None, True)])
        await db.save_planned_trips(pool, planned)
        rows = await pool.fetch("SELECT trip_id, canceled FROM trips ORDER BY trip_id")
        assert [tuple(r) for r in rows] == [("T1", True), ("T2", False)]

    run_with_pool(pg_url, scenario)
