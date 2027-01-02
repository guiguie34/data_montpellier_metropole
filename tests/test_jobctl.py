"""Ordres donnés au collecteur en marche : lancer, suspendre, reprendre ; purge refusée sans sauvegarde."""

import asyncio
from datetime import datetime, timedelta, timezone

import fakeredis
import pytest

from backend import db, jobctl
from backend.catalog import JOBS
from backend.collector import Collector
from tests.test_db import pg_url, run_with_pool  # noqa: F401  (pg_url est une fixture)


async def until(condition, timeout=8):
    async with asyncio.timeout(timeout):
        while not await condition():
            await asyncio.sleep(0.02)


class Running:
    """Collecteur dont les tâches ne font que noter leur passage, avec ses vraies boucles."""

    def __init__(self, pool, monkeypatch):
        monkeypatch.setattr("backend.collector.ORDERS_PERIOD_S", 0.05)
        monkeypatch.setattr(jobctl, "POLL_S", 0.02)
        self.pool, self.calls, self.error = pool, [], None
        self.gate = asyncio.Event()
        self.gate.set()
        self.col = col = Collector(pool, fakeredis.FakeAsyncRedis(decode_responses=True), None, lock=None)
        col.lock = None

        async def ready():
            return True

        col.bootstrap = ready
        col._startup_context = self.nothing
        for name, method in {"tam-live": "tick_live", "tam-alertes": "tick_alerts", "sncf-retards": "tick_sncf_delays",
                             "meteo": "tick_weather", "spectacles": "tick_shows"}.items():
            setattr(col, method, self.job(name, 3600.0))
        for name, method in {"ponctualite": "run_punctuality", "matchs": "run_matches"}.items():
            setattr(col, method, self.job(name, None))

    async def nothing(self):
        pass

    def job(self, name, delay):
        async def run(force=False):
            started = self.col.clock()
            self.calls.append((name, force))
            await self.gate.wait()
            await self.col._record_status(name, started, self.error is None, self.error, continuous=False)
            return delay

        return run

    def count(self, name):
        return sum(called == name for called, _ in self.calls)

    async def row(self, name):
        return await self.pool.fetchrow("SELECT * FROM job_health WHERE name = $1", name)

    async def __aenter__(self):
        self.task = asyncio.create_task(self.col.run())

        async def started():
            return self.count("tam-live") or "tam-live" in self.col._paused

        await until(started)
        return self

    async def __aexit__(self, *_):
        self.gate.set()
        self.col.request_shutdown()
        await self.task


def test_launch_runs_now_and_reports_the_result(pg_url, monkeypatch, capsys):  # noqa: F811
    async def scenario(pool):
        async with Running(pool, monkeypatch) as run:
            assert await jobctl.launch(pool, "ponctualite") == 0
            assert run.count("ponctualite") == 1
            # L'échéance habituelle reste programmée.
            assert next(t for t in run.col._scheduler.tasks if t.name == "ponctualite").next_run > run.col.clock()

            # Une copie encore fraîche n'empêche pas une boucle demandée de télécharger de nouveau.
            assert await jobctl.launch(pool, "meteo") == 0
            assert [force for name, force in run.calls if name == "meteo"] == [False, True]

            run.error = "panne"
            assert await jobctl.launch(pool, "matchs") == 1
            assert "En échec : panne" in capsys.readouterr().out

    run_with_pool(pg_url, scenario)


def test_a_second_order_waits_for_the_first_run(pg_url, monkeypatch):  # noqa: F811
    async def scenario(pool):
        async with Running(pool, monkeypatch) as run:
            run.gate.clear()
            first = asyncio.create_task(jobctl.launch(pool, "ponctualite"))

            async def running():
                return run.count("ponctualite") == 1

            await until(running)
            assert (await run.row("ponctualite"))["running_since"] is not None
            await jobctl.launch(pool, "ponctualite", follow=False)
            await asyncio.sleep(0.3)
            assert run.count("ponctualite") == 1
            run.gate.set()
            assert await first == 0

            async def done():
                return run.count("ponctualite") == 2 and (await run.row("ponctualite"))["running_since"] is None

            await until(done)

    run_with_pool(pg_url, scenario)


def test_pause_survives_a_restart_and_resume_wakes_the_loop(pg_url, monkeypatch):  # noqa: F811
    async def scenario(pool):
        await db.save_catalog(pool, JOBS)
        for name in ("tam-alertes", "matchs"):
            assert await jobctl.set_paused(pool, name, True) == 0
        async with Running(pool, monkeypatch) as run:
            assert (await run.row("tam-alertes"))["state"] == "paused"
            run.col._scheduler.reschedule("matchs", 0)
            run.col._wakes["planificateur"].set()
            await asyncio.sleep(0.3)
            assert run.count("tam-alertes") == run.count("matchs") == 0

            # Demandée, une tâche en pause passe une fois et reste en pause.
            assert await jobctl.launch(pool, "tam-alertes") == 0
            assert run.count("tam-alertes") == 1
            assert (await run.row("tam-alertes"))["state"] == "paused"

            await jobctl.set_paused(pool, "tam-alertes", False)

            async def resumed():
                return run.count("tam-alertes") == 2

            await until(resumed)
            assert run.count("matchs") == 0

    run_with_pool(pg_url, scenario)


def test_an_interrupted_run_is_neither_running_nor_restarted(pg_url, monkeypatch, capsys):  # noqa: F811
    async def scenario(pool):
        await db.save_catalog(pool, JOBS)
        await pool.execute("UPDATE jobs SET requested_at = now() WHERE name IN ('ponctualite', 'sauvegarde')")
        assert await db.sync_orders(pool, set()) == (set(), {"ponctualite"})  # la sauvegarde a son propre service
        async with Running(pool, monkeypatch) as run:
            async def cleared():
                return (await run.row("ponctualite"))["running_since"] is None

            await until(cleared)
            assert run.count("ponctualite") == 0
        assert await jobctl.show(pool) == 0
        assert "demandée" in next(line for line in capsys.readouterr().out.splitlines() if line.startswith("sauvegarde"))

    run_with_pool(pg_url, scenario)


def test_order_without_collector_stays_pending(pg_url, monkeypatch, capsys):  # noqa: F811
    async def scenario(pool):
        assert await jobctl.launch(pool, "purge") == 1  # tâches pas encore connues de la base
        await db.save_catalog(pool, JOBS)
        monkeypatch.setattr(jobctl, "POLL_S", 0.01)
        monkeypatch.setattr(jobctl, "TAKEN_S", 0)
        assert await jobctl.launch(pool, "purge") == 1
        assert "« collector » tourne-t-il" in capsys.readouterr().out
        assert await pool.fetchval("SELECT requested_at FROM jobs WHERE name = 'purge'") is not None

    run_with_pool(pg_url, scenario)


@pytest.mark.parametrize("argv", [[], ["lancer", "inconnue"], ["pause", "sauvegarde"]])
def test_wrong_commands_are_refused_before_any_connection(argv):
    with pytest.raises(SystemExit) as refused:
        asyncio.run(jobctl.main(argv))
    assert refused.value.code == 2


def test_purge_needs_a_recent_backup_when_required(pg_url, monkeypatch):  # noqa: F811
    async def scenario(pool):
        purged = []

        async def purge(*_):
            purged.append(True)

        monkeypatch.setattr(db, "purge", purge)
        col = Collector(pool, None, None, backup_required=True)
        col.lock = None
        now = datetime.now(timezone.utc)
        for age in (None, 27):
            if age:
                await db.save_document(pool, "sauvegarde", b"", None, now - timedelta(hours=age))
            assert await col.run_purge() == 3600
        assert "sauvegarde" in await pool.fetchval("SELECT error FROM jobs WHERE name = 'purge'")
        assert not purged
        await db.save_document(pool, "sauvegarde", b"", None, now - timedelta(hours=25))
        assert await col.run_purge() is None
        col.backup_required = False
        await pool.execute("DELETE FROM documents")
        assert await col.run_purge() is None
        assert len(purged) == 2

    run_with_pool(pg_url, scenario)
