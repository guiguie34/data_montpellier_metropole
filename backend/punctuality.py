"""Ponctualité réelle des trams et du Bustram : types de jour, agrégation et horaires prévus."""

import csv
import io
import logging
import math
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import date, datetime
from itertools import groupby

from .download import open_zip
from .gtfs import Network, line_sort_key
from .ridership import PARIS, day_kind

log = logging.getLogger(__name__)

DAY_TYPES = (
    "week",
    "week_break",
    "week_summer",
    "saturday",
    "saturday_break",
    "saturday_summer",
    "sunday",
    "sunday_break",
    "sunday_summer",
    "holiday",
)

DAY_TYPE_LABELS = {
    "week": "Semaine scolaire",
    "week_break": "Semaine de vacances",
    "week_summer": "Semaine d’été",
    "saturday": "Samedi hors vacances",
    "saturday_break": "Samedi de vacances",
    "saturday_summer": "Samedi d’été",
    "sunday": "Dimanche hors vacances",
    "sunday_break": "Dimanche de vacances",
    "sunday_summer": "Dimanche d’été",
    "holiday": "Jour férié",
}

MAX_DAYS_PER_TYPE = 30
MATCH_WINDOW_MIN = 2
REFERENCE_DAYS = 5
MIN_DIRECTION_SHARE = 0.1  # en dessous, l'arrêt suivant vient d'un passage manquant, pas d'une vraie direction
MIN_TERMINUS_SHARE = 0.03  # en dessous, la course a sans doute été perdue de vue en route
MAX_ABS_DELAY_S = 30 * 60
MIN_DAYS_FOR_STATS = 3

def is_auto_excluded(day: date) -> bool:
    """Le 1er mai, aucun tram ne circule à Montpellier."""
    return day.month == 5 and day.day == 1


def calendar_bounds(holidays: list[tuple[date, date]]) -> tuple[date, date] | None:
    """Bornes [début, fin) couvertes par le calendrier scolaire embarqué."""
    if not holidays:
        return None
    return min(a for a, _ in holidays), max(b for _, b in holidays)


def punctuality_day_type(
    day: date,
    holidays: list[tuple[date, date]],
    *,
    warn: bool = False,
) -> str | None:
    """Classe une date dans l'un des dix types de jour, ou None hors calendrier scolaire."""
    kind = day_kind(day, holidays)
    if kind == "holiday":
        return "holiday"
    bounds = calendar_bounds(holidays)
    if bounds is None or not (bounds[0] <= day < bounds[1]):
        if warn:
            log.warning(
                "Date %s hors du calendrier scolaire embarqué, ignorée pour la ponctualité",
                day.isoformat(),
            )
        return None
    if kind.endswith("_break"):
        july_14 = date(day.year, 7, 14)
        for start, end in holidays:
            if start <= day < end:
                if start <= july_14 < end:
                    return f"{kind.removesuffix('_break')}_summer"
                break
    return kind


def legs(stations: list[str]) -> list[tuple[int, str, str]]:
    """Pour chaque départ d'une course : son rang, l'arrêt suivant et le terminus.

    L'arrêt suivant donne le sens. Le nom du terminus ne suffit pas : la TaM le réécrit au fil des
    périodes, et la ligne 4 porte le même dans les deux sens.
    """
    out = []
    following = None
    for i in range(len(stations) - 1, -1, -1):
        if i + 1 < len(stations) and stations[i + 1] != stations[i]:
            following = stations[i + 1]
        if following is not None:
            out.append((i, following, stations[-1]))
    return out[::-1]


def planned_minute_paris(service_day: date, planned_at: datetime) -> int | None:
    """Minutes depuis minuit du jour de service en heure locale de Paris (dépasse 1440 après minuit)."""
    # L'heure murale de Paris reste cohérente les jours de changement d'heure (pas d'écart d'une heure).
    local = planned_at.astimezone(PARIS)
    day_diff = (local.date() - service_day).days
    wall_s = (
        day_diff * 86400
        + local.hour * 3600
        + local.minute * 60
        + local.second
        + local.microsecond / 1_000_000
    )
    minute = math.floor((wall_s + 30.0) / 60.0)
    if minute < 0 or minute >= 2880:
        return None
    return minute


def _clock_minute(clock: str) -> int:
    """Arrondit une heure GTFS « HH:MM:SS » (pouvant dépasser 24:00:00) à la minute."""
    hours, minutes, seconds = clock.split(":")
    total_s = int(hours) * 3600 + int(minutes) * 60 + int(seconds)
    return (total_s + 30) // 60


def loop_way(headsign: str | None, direction_id: str | None) -> str | None:
    """Sens A ou B d'une ligne en boucle.

    La TaM ne l'écrit plus après le terminus depuis janvier 2027 ; son code de sens dit la même chose.
    """
    letter = (headsign or "").split()[-1:]
    if letter in (["A"], ["B"]):
        return letter[0]
    return {"0": "A", "1": "B"}.get(direction_id or "")


def _percentile(ordered: list[int], p: float) -> float:
    idx = p * (len(ordered) - 1)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return float(ordered[lo])
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (idx - lo)


def summarize_delays(delays: list[int]) -> tuple[int, int, int]:
    """Renvoie (médiane, 10e centile, 90e centile) en secondes."""
    ordered = sorted(delays)
    typical = round(_percentile(ordered, 0.5))
    early = math.floor(_percentile(ordered, 0.1))
    late = math.ceil(_percentile(ordered, 0.9))
    return typical, early, late


def match_day_passages(
    ref_minutes: list[int],
    passages: list[tuple[int, int, str]],
    window_min: int = MATCH_WINDOW_MIN,
) -> dict[int, tuple[int, str]]:
    """Rattache les passages d'une journée aux départs de référence (bijection partielle ≤ ±2 min).

    Les paires les plus proches passent d'abord ; à égalité, le départ le plus tôt puis le passage
    le plus tôt et l'identifiant de course assurent un choix déterministe.
    """
    candidates = []
    n_refs = len(ref_minutes)
    for idx, (p_min, delay_s, trip_id) in enumerate(passages):
        pos = bisect_left(ref_minutes, p_min - window_min)
        while pos < n_refs and ref_minutes[pos] <= p_min + window_min:
            r_min = ref_minutes[pos]
            candidates.append((abs(p_min - r_min), r_min, p_min, trip_id, idx, delay_s))
            pos += 1
    candidates.sort()

    matched: dict[int, tuple[int, str]] = {}
    used_passages: set[int] = set()
    for _, r_min, _, trip_id, idx, delay_s in candidates:
        if r_min in matched or idx in used_passages:
            continue
        matched[r_min] = delay_s, trip_id
        used_passages.add(idx)
    return matched


def reference_minutes(days: list[list[tuple[int, int, str]]]) -> list[int]:
    """Départs habituels : ceux du jour le plus récent, complétés par les jours juste avant.

    Un seul jour ne suffit pas : une panne du collecteur ou une course supprimée effacerait des départs.
    """
    minutes: list[int] = []
    for passages in days:
        known = list(minutes)
        for minute in sorted({m for m, _, _ in passages}):
            if all(abs(minute - other) > MATCH_WINDOW_MIN for other in known):
                minutes.append(minute)
    return sorted(minutes)


def compute_day_type_delays(day_type: str, line_id: str, passages: list[tuple]) -> list[tuple]:
    """Agrège les passages d'une ligne et d'un type de jour en lignes prêtes pour `typical_delays`.

    Les passages d'une course se suivent, dans l'ordre, y compris les arrêts non desservis.
    """
    if day_type not in DAY_TYPE_LABELS:
        raise ValueError(f"Type de jour inconnu : {day_type}")

    grouped: dict[tuple[str, str], dict[date, list[tuple[int, int, str]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    ends: dict[tuple[date, str], str] = {}
    directions: dict[str, Counter] = defaultdict(Counter)
    for (service_day, trip_id), trip in groupby(passages, key=lambda p: (p[0], p[1])):
        stops = list(trip)
        for i, following, terminus in legs([p[2] for p in stops]):
            _, _, station_id, planned_at, estimated_at, skipped = stops[i]
            directions[station_id][following] += 1
            ends[service_day, trip_id] = terminus
            if skipped or planned_at is None or estimated_at is None:
                continue
            delay_s = round((estimated_at - planned_at).total_seconds())
            p_min = planned_minute_paris(service_day, planned_at)
            if abs(delay_s) > MAX_ABS_DELAY_S or p_min is None:
                continue
            grouped[station_id, following][service_day].append((p_min, delay_s, trip_id))

    finished = Counter(ends.values())
    termini = {t for t, n in finished.items() if n >= MIN_TERMINUS_SHARE * finished.total()}
    recent = sorted({day for by_day in grouped.values() for day in by_day}, reverse=True)[:REFERENCE_DAYS]
    result: list[tuple] = []
    for (station_id, following), by_day in sorted(grouped.items()):
        seen = directions[station_id]
        if seen[following] < MIN_DIRECTION_SHARE * seen.total():
            continue
        ref_minutes = reference_minutes([by_day[day] for day in recent if day in by_day])
        buckets: dict[int, list[tuple[date, int, str]]] = {m: [] for m in ref_minutes}

        for day in sorted(by_day):
            for r_min, (delay_s, trip_id) in match_day_passages(ref_minutes, by_day[day]).items():
                buckets[r_min].append((day, delay_s, ends[day, trip_id]))

        for r_min in ref_minutes:
            obs = buckets[r_min]
            if not obs:
                continue
            observed_on = [d for d, _, _ in obs]
            delays = [s for _, s, _ in obs]
            last = Counter(t for _, _, t in reversed(obs) if t in termini).most_common(1)
            terminus = last[0][0] if last else None
            count = len(delays)
            if count < MIN_DAYS_FOR_STATS:
                typical = early = late = None
            else:
                typical, early, late = summarize_delays(delays)
            result.append(
                (
                    station_id,
                    line_id,
                    following,
                    terminus,
                    day_type,
                    r_min,
                    delays,
                    observed_on,
                    typical,
                    early,
                    late,
                    count,
                )
            )
    return result


def tram_schedule(gtfs_zip: bytes, network: Network, day: date) -> dict:
    """Départs prévus du jour pour les trams et le Bustram (hors arrivées au terminus)."""
    wanted = day.strftime("%Y%m%d")
    tram_lines = {
        line.id: line for line in network.lines.values() if line.mode == "tram"
    }
    stop_to_station = {
        stop_id: station.id
        for station in network.stations.values()
        for stop_id in station.stop_ids
    }
    line_rank = {
        line.id: idx
        for idx, line in enumerate(sorted(tram_lines.values(), key=line_sort_key))
    }

    with open_zip(gtfs_zip) as archive:

        def rows(name):
            with archive.open(f"{name}.txt") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        services = {
            r["service_id"]
            for r in rows("calendar_dates")
            if r["date"] == wanted and r["exception_type"] == "1"
        }
        running: dict[str, str] = {}
        ways: dict[str, str | None] = {}
        for r in rows("trips"):
            if r["service_id"] not in services:
                continue
            line = tram_lines.get(r["route_id"])
            if line is None:
                continue
            running[r["trip_id"]] = line.id
            ways[r["trip_id"]] = loop_way(r.get("trip_headsign"), r.get("direction_id"))

        trip_stops: dict[str, list[tuple[int, str, int]]] = defaultdict(list)
        for r in rows("stop_times"):
            trip_id = r["trip_id"]
            if trip_id not in running:
                continue
            station_id = stop_to_station.get(r["stop_id"])
            clock = r.get("departure_time") or r.get("arrival_time")
            if station_id is None or not clock:
                continue
            minute = _clock_minute(clock)
            if 0 <= minute < 2880:
                trip_stops[trip_id].append((int(r["stop_sequence"]), station_id, minute))

    by_station: dict[str, dict[tuple[str, str], dict[int, str]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    loops: set[str] = set()
    letters: dict[tuple[str, str, str], str | None] = {}
    for trip_id, stops in sorted(trip_stops.items()):
        stops.sort()
        if len(stops) > 2 and stops[0][1] == stops[-1][1]:
            loops.add(running[trip_id])
        for i, following, terminus in legs([station for _, station, _ in stops]):
            _, station_id, minute = stops[i]
            by_station[station_id][running[trip_id], following].setdefault(minute, terminus)
            letters.setdefault((station_id, running[trip_id], following), ways[trip_id])

    stations_out = {}
    for station_id, series in sorted(by_station.items()):
        ordered = sorted(
            series.items(),
            key=lambda item: (line_rank.get(item[0][0], 999), item[0][0], item[0][1]),
        )
        stations_out[station_id] = [
            [
                line_id,
                following,
                [[m, departures[m]] for m in sorted(departures)],
                letters[station_id, line_id, following] if line_id in loops else None,
            ]
            for (line_id, following), departures in ordered
        ]
    return {"date": day.isoformat(), "stations": stations_out}


def build_station_payload(
    station_id: str,
    rows,
    today: date,
    holidays: list[tuple[date, date]],
    *,
    today_schedule: list | None = None,
    line_order: dict[str, int] | None = None,
) -> dict:
    """Assemble la réponse compacte de /api/punctuality/{station_id}."""
    today_type = punctuality_day_type(today, holidays)
    today_label = DAY_TYPE_LABELS[today_type] if today_type is not None else None
    rank = line_order or {}

    by_type: dict[str, dict[tuple[str, str], dict[int, list]]] = defaultdict(
        lambda: defaultdict(dict)
    )

    for row in rows:
        day_type = row["day_type"]
        line_id = row["line_id"]
        following = row["next_station"]
        terminus = row["terminus"]
        minute = int(row["planned_minute"])
        days_count = int(row["days"])
        if days_count < MIN_DAYS_FOR_STATS:
            by_type[day_type][line_id, following][minute] = [minute, days_count, terminus]
            continue
        obs_iso = [d.isoformat() for d in row["observed_on"]]
        by_type[day_type][line_id, following][minute] = [
            minute,
            days_count,
            terminus,
            int(row["typical"]),
            int(row["early"]),
            int(row["late"]),
            [int(v) for v in row["delays"]],
            obs_iso,
        ]

    ways = {(line_id, following): way for line_id, following, _, way in today_schedule or ()}

    # Aujourd'hui, l'horaire publié fait foi : chaque départ prévu reçoit l'historique du même départ.
    if today_type is not None and today_schedule:
        history = by_type[today_type]
        planned: dict[tuple[str, str], dict[int, list]] = {}
        for line_id, following, departures, _ in today_schedule:
            known = history.get((line_id, following), {})
            minutes = [m for m, _ in departures]
            matched = match_day_passages(minutes, [(m, m, "") for m in sorted(known)])
            planned[line_id, following] = {
                m: [m, known[matched[m][0]][1], terminus, *known[matched[m][0]][3:]]
                if m in matched
                else [m, 0, terminus]
                for m, terminus in departures
            }
        by_type[today_type] = planned

    dates = sorted(
        {iso for series in by_type.values() for deps in series.values() for d in deps.values() if len(d) > 3 for iso in d[7]}
    )
    date_index = {iso: idx for idx, iso in enumerate(dates)}

    types_out: dict[str, list[dict]] = {}
    for day_type in DAY_TYPES:
        series_map = by_type.get(day_type)
        if not series_map:
            continue
        ordered_series = sorted(
            series_map.items(),
            key=lambda item: (rank.get(item[0][0], 999), item[0][0], ways.get(item[0]) or "", item[0][1]),
        )
        entries = []
        for (line_id, following), dep_map in ordered_series:
            if not dep_map:
                continue
            # Le terminus le plus fréquent en premier ; chaque départ cite le sien par son rang.
            termini = [t for t, _ in Counter(d[2] for d in dep_map.values() if d[2]).most_common()]
            departures = []
            for minute in sorted(dep_map):
                item = [*dep_map[minute]]
                item[2] = termini.index(item[2]) if item[2] else None
                if len(item) > 3:
                    item[7] = [date_index[iso] for iso in item[7]]
                departures.append(item)
            entry = {"line": line_id, "next": following, "termini": termini, "departures": departures}
            if way := ways.get((line_id, following)):
                entry["loop"] = way
            entries.append(entry)
        if entries:
            types_out[day_type] = entries

    return {
        "station": station_id,
        "today": today_type,
        "today_label": today_label,
        "dates": dates,
        "types": types_out,
    }
