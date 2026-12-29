"""Ponctualité réelle des trams et du Bustram : types de jour, agrégation et horaires prévus."""

import csv
import io
import logging
import math
from bisect import bisect_left
from collections import defaultdict
from datetime import date, datetime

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
MAX_ABS_DELAY_S = 30 * 60
MIN_DAYS_FOR_STATS = 3

# Libellés lisibles pour les girouettes abrégées ou circulaires publiées par la TaM.
_LINE4_HEADSIGNS = {
    "garcia lorca a": "Boucle A · par Observatoire",
    "garcia lorca b": "Boucle B · par Les Aubes",
    "gare saint-roch a": "Gare Saint-Roch (boucle A)",
    "gare st-roch a": "Gare Saint-Roch (boucle A)",
    "gare saint-roch b": "Gare Saint-Roch (boucle B)",
    "gare st-roch b": "Gare Saint-Roch (boucle B)",
}

_COMMON_HEADSIGNS = {
    "gare sud france": "Gare Sud de France",
    "nd de sablassou": "Notre-Dame de Sablassou",
    "st-jean de vedas": "Saint-Jean-de-Védas",
    "perols etang": "Pérols Étang de l’Or",
    "gres de montp.": "Grés de Montpellier",
    "pl. de l'europe": "Place de l’Europe",
}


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


def normalize_headsign(line_name: str, headsign: str | None) -> str | None:
    """Nettoie une direction TaM et rend les deux sens de la ligne 4 circulaires explicites."""
    if not headsign:
        return None
    cleaned = " ".join(headsign.split())
    if not cleaned:
        return None
    key = cleaned.replace("’", "'").lower()
    if str(line_name).strip() == "4" and key in _LINE4_HEADSIGNS:
        return _LINE4_HEADSIGNS[key]
    if key in _COMMON_HEADSIGNS:
        return _COMMON_HEADSIGNS[key]
    return cleaned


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
) -> dict[int, int]:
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

    matched: dict[int, int] = {}
    used_passages: set[int] = set()
    for _, r_min, _, _, idx, delay_s in candidates:
        if r_min in matched or idx in used_passages:
            continue
        matched[r_min] = delay_s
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


def compute_day_type_delays(day_type: str, passages: list[tuple]) -> list[tuple]:
    """Agrège les passages d'un type de jour en lignes prêtes pour `typical_delays`."""
    if day_type not in DAY_TYPE_LABELS:
        raise ValueError(f"Type de jour inconnu : {day_type}")

    grouped: dict[tuple[str, str, str], dict[date, list[tuple[int, int, str]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for service_day, trip_id, station_id, line_id, line_name, raw_headsign, planned_at, estimated_at in passages:
        if planned_at is None or estimated_at is None:
            continue
        headsign = normalize_headsign(line_name, raw_headsign)
        if headsign is None:
            continue
        delay_s = round((estimated_at - planned_at).total_seconds())
        if abs(delay_s) > MAX_ABS_DELAY_S:
            continue
        p_min = planned_minute_paris(service_day, planned_at)
        if p_min is None:
            continue
        grouped[station_id, line_id, headsign][service_day].append((p_min, delay_s, trip_id))

    recent = sorted({day for by_day in grouped.values() for day in by_day}, reverse=True)[:REFERENCE_DAYS]
    result: list[tuple] = []
    for (station_id, line_id, headsign), by_day in sorted(grouped.items()):
        ref_minutes = reference_minutes([by_day[day] for day in recent if day in by_day])
        buckets: dict[int, list[tuple[date, int]]] = {m: [] for m in ref_minutes}

        for day in sorted(by_day):
            for r_min, delay_s in match_day_passages(ref_minutes, by_day[day]).items():
                buckets[r_min].append((day, delay_s))

        for r_min in ref_minutes:
            obs = buckets[r_min]
            if not obs:
                continue
            observed_on = [d for d, _ in obs]
            delays = [s for _, s in obs]
            count = len(delays)
            if count < MIN_DAYS_FOR_STATS:
                typical = early = late = None
            else:
                typical, early, late = summarize_delays(delays)
            result.append(
                (
                    station_id,
                    line_id,
                    headsign,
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
        running: dict[str, tuple[str, str]] = {}
        for r in rows("trips"):
            if r["service_id"] not in services:
                continue
            line = tram_lines.get(r["route_id"])
            if line is None:
                continue
            headsign = normalize_headsign(line.name, r.get("trip_headsign"))
            if headsign is None:
                continue
            running[r["trip_id"]] = (line.id, headsign)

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

    by_station: dict[str, dict[tuple[str, str], set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    for trip_id, stops in trip_stops.items():
        if len(stops) < 2:
            continue
        stops.sort()
        line_id, headsign = running[trip_id]
        # Le dernier arrêt de la course est une arrivée au terminus, pas un départ.
        for _, station_id, minute in stops[:-1]:
            by_station[station_id][line_id, headsign].add(minute)

    stations_out = {}
    for station_id, series in sorted(by_station.items()):
        ordered = sorted(
            series.items(),
            key=lambda item: (line_rank.get(item[0][0], 999), item[0][0], item[0][1]),
        )
        stations_out[station_id] = [
            [line_id, headsign, sorted(minutes)]
            for (line_id, headsign), minutes in ordered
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
        headsign = row["headsign"]
        minute = int(row["planned_minute"])
        days_count = int(row["days"])
        if days_count < MIN_DAYS_FOR_STATS:
            by_type[day_type][line_id, headsign][minute] = [minute, days_count]
            continue
        obs_iso = [d.isoformat() for d in row["observed_on"]]
        by_type[day_type][line_id, headsign][minute] = [
            minute,
            days_count,
            int(row["typical"]),
            int(row["early"]),
            int(row["late"]),
            [int(v) for v in row["delays"]],
            obs_iso,
        ]

    # Aujourd'hui, l'horaire publié fait foi : chaque départ prévu reçoit l'historique du même départ.
    if today_type is not None and today_schedule:
        history = by_type[today_type]
        planned: dict[tuple[str, str], dict[int, list]] = {}
        for line_id, headsign, minutes in today_schedule:
            known = history.get((line_id, headsign), {})
            matched = match_day_passages(sorted(minutes), [(m, m, "") for m in sorted(known)])
            planned[line_id, headsign] = {
                m: [m, *known[matched[m]][1:]] if m in matched else [m, 0] for m in minutes
            }
        by_type[today_type] = planned

    dates = sorted(
        {iso for series in by_type.values() for deps in series.values() for d in deps.values() if len(d) > 2 for iso in d[6]}
    )
    date_index = {iso: idx for idx, iso in enumerate(dates)}

    types_out: dict[str, list[dict]] = {}
    for day_type in DAY_TYPES:
        series_map = by_type.get(day_type)
        if not series_map:
            continue
        ordered_series = sorted(
            series_map.items(),
            key=lambda item: (rank.get(item[0][0], 999), item[0][0], item[0][1]),
        )
        entries = []
        for (line_id, headsign), dep_map in ordered_series:
            departures = []
            for minute in sorted(dep_map):
                item = dep_map[minute]
                if len(item) == 2:
                    departures.append(item)
                else:
                    departures.append(
                        [
                            item[0],
                            item[1],
                            item[2],
                            item[3],
                            item[4],
                            item[5],
                            [date_index[iso] for iso in item[6]],
                        ]
                    )
            if departures:
                entries.append(
                    {
                        "line": line_id,
                        "headsign": headsign,
                        "departures": departures,
                    }
                )
        if entries:
            types_out[day_type] = entries

    return {
        "station": station_id,
        "today": today_type,
        "today_label": today_label,
        "dates": dates,
        "types": types_out,
    }
