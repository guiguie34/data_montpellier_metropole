"""Catalogue des tâches, leur dernier état en base et la vue lue par Grafana."""

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import fakeredis
import httpx

from backend import db
from backend.catalog import JOBS, Job
from backend.collector import Collector
from tests.test_db import pg_url, run_with_pool  # noqa: F401  (pg_url est une fixture)

ROOT = Path(__file__).parent.parent
NAMES = {job.name for job in JOBS}


def at(**ago):
    return datetime.now(timezone.utc) - timedelta(**ago)


async def health(pool):
    return {r["name"]: (r["state"], r["causes"]) for r in await pool.fetch("SELECT * FROM job_health")}


def test_catalog_matches_the_collector():
    planned = {task.name for task in Collector(None, None, None).build_scheduler().tasks}
    code = (ROOT / "backend" / "collector.py").read_text(encoding="utf-8")
    loops = set(re.findall(r'_loop_dynamic\("([\w-]+)"', code))
    assert planned | loops | {"sauvegarde"} == NAMES
    assert set(re.findall(r'_record_status\(\s*"([\w-]+)"', code)) == NAMES - {"sauvegarde"}


def test_dependencies_come_first_so_they_never_loop():
    seen = set()
    for job in JOBS:
        assert set(job.after) <= seen, job.name
        seen.add(job.name)


def test_no_job_hides_another_in_the_graph():
    for i, job in enumerate(JOBS):
        for other in JOBS[:i]:
            (x, y), (u, v) = job.spot, other.spot
            assert abs(x - u) > 0.9 or abs(y - v) > 0.9, (job.name, other.name)


def test_health_follows_a_problem_down_the_graph(pg_url):  # noqa: F811
    chain = tuple(Job(name, "", 60, (0, 0), after) for name, after in zip("abcde", ((), ("a",), ("b",), (), ())))

    async def scenario(pool):
        await db.save_catalog(pool, chain)
        assert {state for state, _ in (await health(pool)).values()} == {"never"}
        now = at()
        await db.save_job_states(
            pool,
            [("a", now, 2.0, False, "panne"), ("b", now, 1.0, True, None), ("c", now, 1.0, True, None), ("d", at(minutes=5), 1.0, True, None)],
        )
        assert await health(pool) == {
            "a": ("failed", []), "b": ("upstream", ["a"]), "c": ("upstream", ["a"]), "d": ("late", []), "e": ("never", []),
        }
        await db.save_job_states(pool, [("a", at(), None, True, None)])
        found = await health(pool)
        assert [found[name][0] for name in "abc"] == ["ok"] * 3
        assert await pool.fetchval("SELECT duration_s FROM jobs WHERE name = 'a'") == 2.0

        # Une tâche retirée du code disparaît ; les autres gardent leur état.
        await db.save_catalog(pool, chain[:3])
        assert list(await health(pool)) == ["a", "b", "c"]
        assert (await health(pool))["a"][0] == "ok"

    run_with_pool(pg_url, scenario)


def test_first_start_takes_the_last_state_from_the_history(pg_url):  # noqa: F811
    async def scenario(pool):
        good, bad = at(hours=3), at(hours=1)
        await db.record_run(pool, "purge", good - timedelta(seconds=4), good, True)
        await db.record_run(pool, "purge", bad - timedelta(seconds=2), bad, False, "panne")
        for _ in range(2):
            await db.save_catalog(pool, JOBS)
            row = await pool.fetchrow("SELECT * FROM jobs WHERE name = 'purge'")
            assert (row["ok"], row["error"], row["finished_at"], row["last_success"]) == (False, "panne", bad, good)
            assert row["duration_s"] == 2.0
        assert (await health(pool))["traces"][0] == "never"

    run_with_pool(pg_url, scenario)


def test_collector_saves_each_state_and_catches_up_after_an_outage(pg_url, monkeypatch):  # noqa: F811
    async def scenario(pool):
        async with httpx.AsyncClient() as client:
            col = Collector(pool, fakeredis.FakeAsyncRedis(decode_responses=True), client)
            col._lock_state = "held"
            now = col.clock()
            await col._record_status("tam-live", now - 1, True, continuous=True)
            await col._record_status("meteo", now, True, continuous=True, at=now - 600)  # copie encore fraîche
            rows = {r["name"]: r for r in await pool.fetch("SELECT * FROM jobs")}
            assert set(rows) == NAMES
            assert rows["tam-live"]["ok"] and rows["tam-live"]["duration_s"] >= 1
            assert rows["meteo"]["duration_s"] is None

            save = db.save_job_states

            async def down(*_):
                raise OSError("base arrêtée")

            monkeypatch.setattr(db, "save_job_states", down)
            await col._record_status("purge", now, False, "panne", continuous=False)
            monkeypatch.setattr(db, "save_job_states", save)
            await col._record_status("tam-live", now, True, continuous=True)
            assert (await health(pool))["purge"][0] == "failed"
            assert col._pending_states == {}

            sched = col.build_scheduler()
            await col._save_next_runs(sched)
            following = await pool.fetchval("SELECT next_run FROM jobs WHERE name = 'purge'")
            assert following.timestamp() == next(t.next_run for t in sched.tasks if t.name == "purge")

            async def refused(day=None):
                return "Trains : illisible"

            monkeypatch.setattr(col, "refresh_service_day", refused)
            col.check_lock = lambda: _held()
            await col.run_service_day()
            run = await pool.fetchrow("SELECT ok, error FROM job_runs WHERE job = 'jour-service'")
            assert tuple(run) == (False, "Trains : illisible")

    async def _held():
        return "held"

    run_with_pool(pg_url, scenario)


def test_dashboard_queries_run_with_the_read_only_account(pg_url, monkeypatch):  # noqa: F811
    monkeypatch.setattr(db, "MONITOR_ROLE", "transports_veille_taches")
    folder = ROOT / "deploy" / "grafana" / "provisioning" / "dashboards"
    dashboard = json.loads((folder / "taches.json").read_text(encoding="utf-8"))
    queries = {(p["title"], t["refId"]): t["rawSql"] for p in dashboard["panels"] for t in p["targets"]}

    async def scenario(pool):
        await db.save_catalog(pool, JOBS)
        await db.ensure_monitor_role(pool, "un-mot-de-passe-d-essai")
        async with pool.acquire() as conn:
            await conn.execute(f"SET ROLE {db.MONITOR_ROLE}")
            try:
                found = {
                    key: await conn.fetch(re.sub(r"\$__timeFilter\((\w+)\)", r"\1 > now() - interval '7 days'", sql))
                    for key, sql in queries.items()
                }
            finally:
                await conn.execute("RESET ROLE")
            await conn.execute(f"DROP OWNED BY {db.MONITOR_ROLE}; DROP ROLE {db.MONITOR_ROLE}")
        nodes, edges = found["Dépendances", "nodes"], found["Dépendances", "edges"]
        assert {n["id"] for n in nodes} == NAMES
        assert all(re.fullmatch(r"#[0-9a-f]{6}", n["color"]) for n in nodes)
        assert {(e["source"], e["target"]) for e in edges} == {(a, job.name) for job in JOBS for a in job.after}

    run_with_pool(pg_url, scenario)
