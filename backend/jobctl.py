"""Commandes des tâches planifiées : liste, lancement, pause et reprise, sans redémarrer le collecteur."""

import argparse
import asyncio
import os
import sys
import time
from zoneinfo import ZoneInfo

from . import db
from .catalog import JOBS

PARIS = ZoneInfo("Europe/Paris")
NAMES = [job.name for job in JOBS]
STATES = {
    "ok": "à jour",
    "failed": "en échec",
    "late": "en retard",
    "upstream": "dépend d'un problème",
    "never": "pas encore passée",
    "paused": "en pause",
}
BACKUP = "sauvegarde"
POLL_S = 1.0
TAKEN_S = 90  # la sauvegarde ne relit ses ordres que toutes les 30 s


def _when(moment) -> str:
    return "–" if moment is None else moment.astimezone(PARIS).strftime("%d/%m %H:%M")


def _duration(seconds) -> str:
    if seconds is None:
        return "–"
    if seconds < 1:
        return "< 1 s"
    minutes, rest = divmod(round(seconds), 60)
    return f"{minutes} min {rest:02}" if minutes else f"{rest} s"


def _table(rows: list[tuple]) -> str:
    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]))]
    return "\n".join("  ".join(cell.ljust(w) for cell, w in zip(row, widths)).rstrip() for row in rows)


async def show(pool) -> int:
    rows = [("TÂCHE", "ÉTAT", "DERNIER", "DURÉE", "PROCHAIN", "FRÉQUENCE", "ERREUR OU CAUSE")]
    for job in await pool.fetch("SELECT * FROM job_health ORDER BY position"):
        if job["running_since"]:
            following = "en cours"
        elif job["requested_at"]:
            following = "demandée"
        else:
            following = "–" if job["state"] == "paused" else _when(job["next_run"])
        rows.append(
            (
                job["name"],
                STATES[job["state"]],
                _when(job["finished_at"]),
                _duration(job["duration_s"]),
                following,
                job["schedule"],
                job["error"] or ", ".join(job["causes"]),
            )
        )
    print(_table(rows))
    return 0


async def launch(pool, name: str, *, follow: bool = True) -> int:
    """Demande un passage, puis attend son résultat : 0 si réussi, 1 sinon."""
    asked = await pool.fetchval(
        "UPDATE jobs SET requested_at = coalesce(requested_at, now()) WHERE name = $1 RETURNING now()", name
    )
    if asked is None:
        print("Le collecteur n'a encore jamais démarré sur cette base.", file=sys.stderr)
        return 1
    print(f"{name} : lancement demandé.", flush=True)
    if not follow:
        return 0
    since, taken = time.monotonic(), False
    while True:
        await asyncio.sleep(POLL_S)
        job = await pool.fetchrow("SELECT * FROM jobs WHERE name = $1", name)
        if job["requested_at"] is not None:
            if time.monotonic() - since > TAKEN_S:
                service = BACKUP if name == BACKUP else "collector"
                print(f"Toujours pas prise en charge : le service « {service} » tourne-t-il ? La demande reste en attente.")
                return 1
            continue
        if job["running_since"] is not None:
            if not taken:
                taken = True
                print("Prise en charge, en attente du résultat (Ctrl+C n'arrête pas la tâche).", flush=True)
            continue
        if job["finished_at"] is None or job["finished_at"] < asked:
            print("Terminée sans résultat : voir « docker compose logs collector ».")
            return 1
        if job["ok"]:
            print(f"Réussie en {_duration(job['duration_s'])}.")
            return 0
        print(f"En échec : {job['error']}")
        return 1


async def set_paused(pool, name: str, paused: bool) -> int:
    changed = await pool.fetchval(
        "UPDATE jobs SET paused = $2 WHERE name = $1 AND paused <> $2 RETURNING true", name, paused
    )
    if not changed:
        print(f"{name} : rien à changer.")
        return 0
    if not paused:
        print(f"{name} : reprise à sa prochaine échéance. Pour ne pas l'attendre : « lancer {name} ».")
        return 0
    print(f"{name} : en pause, même après un redémarrage, jusqu'à « reprendre {name} ».")
    print("Un passage déjà commencé va à son terme.")
    if name == "tam-live":
        print("Attention : sans elle, le site n'affiche plus aucun véhicule au bout de quelques minutes.")
    if users := [job.name for job in JOBS if name in job.after]:
        print(f"Continuent avec ses dernières données : {', '.join(users)}.")
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m backend.jobctl", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True, metavar="commande")
    commands.add_parser("liste", help="état de chaque tâche")
    run = commands.add_parser("lancer", help="lance une tâche maintenant, même en pause")
    run.add_argument("--sans-attendre", action="store_true", help="rend la main sans attendre le résultat")
    pause = commands.add_parser("pause", help="suspend une tâche")
    resume = commands.add_parser("reprendre", help="met fin à la pause")
    for command in (run, pause, resume):
        # Suspendre la sauvegarde bloquerait aussi la purge et déclencherait l'alerte.
        names = NAMES if command is run else [name for name in NAMES if name != BACKUP]
        command.add_argument("tache", choices=names, metavar="tâche", help=", ".join(names))
    return parser


async def main(argv: list[str]) -> int:
    args = _parser().parse_args(argv)
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL doit être défini")
    pool = await db.connect(url, min_size=0, max_size=1)
    try:
        if args.command == "liste":
            return await show(pool)
        if args.command == "lancer":
            return await launch(pool, args.tache, follow=not args.sans_attendre)
        return await set_paused(pool, args.tache, args.command == "pause")
    finally:
        await db.close_pool(pool)


if __name__ == "__main__":
    try:
        raise SystemExit(asyncio.run(main(sys.argv[1:])))
    except KeyboardInterrupt:
        raise SystemExit(130) from None
