"""Simulation des trams et des quais : montées, descentes, et voyageurs laissés à quai.

Tous les trams d'une ligne sont rejoués dans l'ordre de leurs passages. Quand une rame est pleine,
ceux qui n'ont pas pu monter attendent la suivante. Quand un tram s'arrête avant la destination
(terminus partiel) ou bifurque ailleurs, une partie des voyageurs le prend quand même, descend au
dernier arrêt commun et y attend la suite.
"""

import math
from collections import defaultdict
from datetime import date
from operator import add

from google.transit import gtfs_realtime_pb2 as pb

from .motion import Route
from .parameters import DEFAULTS, CrowdingParams, Parameters
from .ridership import CAUSES, NOBODY, Demand, service_time, station_key

# --- Hypothèses par défaut (modifiables en base dans `settings`, domaine `crowding.*`). ---
PASSENGERS_PER_METER = DEFAULTS.crowding.passengers_per_meter
CRUSH = DEFAULTS.crowding.crush
DEFAULT_LENGTH_M = DEFAULTS.crowding.default_length_m
DEFAULT_BUSTRAM_LENGTH_M = DEFAULTS.crowding.default_bustram_length_m
LOAD_LEVELS = DEFAULTS.crowding.load_levels
PLATFORM_LEVELS = DEFAULTS.crowding.platform_levels
BUSY_PLATFORM = DEFAULTS.crowding.busy_platform
MAX_WAIT_S = DEFAULTS.crowding.max_wait_s
SHORT_TURN_SHARE = DEFAULTS.crowding.short_turn_share
# ---

MAIN_STOPS = 3  # arrêts de montée cités dans l'explication

FIRST_GAP_S = DEFAULTS.crowding.first_gap_s
RUN_S = DEFAULTS.crowding.run_s
HISTORY_S = 2 * 3600
HORIZON_S = 3600
CANCELED = pb.TripDescriptor.CANCELED


def level(value: float, thresholds: tuple) -> str:
    low, high = thresholds
    return "low" if value < low else "medium" if value < high else "high"


def default_length(vehicle: str | None = None, params: CrowdingParams | None = None) -> float:
    p = DEFAULTS.crowding if params is None else params
    return p.default_bustram_length_m if vehicle == "bustram" else p.default_length_m


def capacity(
    length: float | None,
    params: CrowdingParams | None = None,
    *,
    vehicle: str | None = None,
) -> float:
    p = DEFAULTS.crowding if params is None else params
    return (length or default_length(vehicle, p)) * p.passengers_per_meter


def _line_vehicle(network, line_id: str) -> str | None:
    lines = getattr(network, "lines", None)
    line = lines.get(line_id) if lines else None
    return getattr(line, "vehicle", None) if line is not None else None


def match_times(route: Route, updates: list) -> dict:
    """{rang de l'arrêt: heure}. À rebours, car une boucle finit au quai où elle commence."""
    result = {}
    end = len(route.stops)
    for stop_id, time in reversed(updates):
        for i in range(end - 1, -1, -1):
            if route.stops[i][0] == stop_id:
                result[i] = time
                end = i
                break
    return result


def complete(times: list, params: CrowdingParams | None = None) -> list:
    """Estime les heures manquantes entre deux heures connues, avant et après."""
    p = DEFAULTS.crowding if params is None else params
    known = [i for i, time in enumerate(times) if time]
    if not known:
        return []
    result = list(times)
    for i in range(len(times)):
        if times[i]:
            continue
        before = max((k for k in known if k < i), default=None)
        after = min((k for k in known if k > i), default=None)
        if before is None:
            result[i] = times[after] - p.run_s * (after - i)
        elif after is None:
            result[i] = times[before] + p.run_s * (i - before)
        else:
            share = (i - before) / (after - before)
            result[i] = times[before] + (times[after] - times[before]) * share
    return result


def add_up(parts) -> tuple:
    return tuple(map(sum, zip(NOBODY, *parts)))


def explanation(causes: tuple, refused: float, full: float) -> dict:
    """Indice d'affluence (100 pour `full` voyageurs) et points apportés par chaque cause."""
    total = round(100 * sum(causes) / full)
    counts = [round(100 * n / full) for n in causes]
    # Les arrondis sont reportés sur la plus grande cause, pour que la somme tombe juste.
    counts[max(range(len(causes)), key=lambda i: abs(causes[i]))] += total - sum(counts)
    return {
        "index": total,
        "causes": {name: n for name, n in zip(CAUSES, counts) if n},
        "refused": round(100 * refused / full),
        **({"traces": True} if not total and sum(causes) > 0.05 else {}),
    }


def scaled(causes: tuple, share: float) -> tuple:
    return tuple(n * share for n in causes)


class Passages:
    """Heures de passage de chaque course, y compris celles sorties du flux."""

    def __init__(self):
        self.trips = {}  # {course: [heure ou None pour chaque arrêt]}

    def update(self, trip_updates: dict, network, event_time, now: float) -> None:
        canceled = set()
        for trip_id, update in trip_updates.items():
            trip = network.trips.get(trip_id)
            if trip is None or trip.route is None:
                continue
            if update.trip.schedule_relationship == CANCELED:
                canceled.add(trip_id)
                continue
            events = [(s.stop_id, event_time(s)) for s in update.stop_time_update]
            size = len(trip.route.stops)
            times = self.trips.setdefault(trip_id, [None] * size)
            if len(times) != size:  # les horaires ont été mis à jour
                times = self.trips[trip_id] = [None] * size
            for i, time in match_times(trip.route, [e for e in events if e[1]]).items():
                times[i] = time
        for trip_id, times in list(self.trips.items()):
            if trip_id not in trip_updates or trip_id in canceled:
                # Course terminée ou supprimée : elle ne passera plus nulle part.
                times = [t if t and t <= now else None for t in times]
            if trip_id not in network.trips or not any(t and t > now - HISTORY_S for t in times):
                del self.trips[trip_id]
            else:
                self.trips[trip_id] = times


class Lengths:
    """Longueur de la rame de chaque course, y compris celles qu'elle fera ou a faites aujourd'hui.

    Le flux ne donne que la course en cours ; les horaires disent lesquelles elle enchaîne.
    """

    def __init__(self):
        self.day = None
        self.known = {}  # {bloc, ou course sans bloc: longueur}
        self.typical = {}  # {ligne: longueur moyenne des rames en service}

    def update(self, observed: dict, network, now: float) -> None:
        """`observed` : {course en cours: longueur}"""
        day = service_time(now)[0]
        if day != self.day:  # les mêmes blocs reviennent chaque jour, avec d'autres rames
            self.day, self.known = day, {}
        lines = defaultdict(list)
        for trip_id, length in observed.items():
            trip = network.trips.get(trip_id)
            if trip and trip.route and length:
                self.known[trip.block or trip_id] = length
                lines[trip.line_id].append(length)
        self.typical |= {line: sum(v) / len(v) for line, v in lines.items()}

    def of(self, trip_id: str, trip) -> float | None:
        return self.known.get(trip.block or trip_id)

    def estimate(self, trip_id: str, trip) -> float | None:
        return self.of(trip_id, trip) or self.typical.get(trip.line_id)


class Snapshot:
    """Résultat d'une simulation."""

    def __init__(self, params: CrowdingParams | None = None):
        self.params = DEFAULTS.crowding if params is None else params
        self.times = {}  # {course: heures complétées}
        self.loads = {}  # {course: voyageurs à bord en quittant chaque arrêt}
        self.capacities = {}
        self.waiting = {}  # {(ligne, quai): voyageurs qui attendent maintenant}
        # De quoi expliquer ces nombres :
        self.names = {}  # {course: arrêts, simplifiés}
        self.boardings = {}  # {course: [{destination: (voyageurs selon CAUSES, dont refusés avant)}]}
        self.queues = {}  # {(ligne, quai): (voyageurs selon CAUSES, refusés, en correspondance, dernier passage)}
        # {(ligne, quai): (heure du prochain tram, voyageurs qui attendront, dont en correspondance)}
        self.expected = {}
        self.left_behind = 0.0


def change_points(
    snapshot: Snapshot,
    targets: dict,
    network,
    params: CrowdingParams | None = None,
) -> dict:
    """{course: {destination non desservie: rang du dernier arrêt où attendre un tram qui y va}}"""
    p = DEFAULTS.crowding if params is None else params
    onward = defaultdict(list)  # {(ligne, quai): [(heure, arrêts suivants)]}
    for trip_id, times in snapshot.times.items():
        trip, names = network.trips[trip_id], snapshot.names[trip_id]
        for i, (stop_id, _) in enumerate(trip.route.stops[:-1]):
            onward[trip.line_id, stop_id].append((times[i], names[i + 1 :]))
    result = {}
    for trip_id, times in snapshot.times.items():
        trip, names = network.trips[trip_id], snapshot.names[trip_id]
        exits = result[trip_id] = {}
        for i in range(len(names) - 1, 0, -1):
            platform = trip.line_id, trip.route.stops[i][0]
            missing = targets.get(platform, set()) - set(names[i + 1 :]) - exits.keys()
            if missing:
                for time, following in onward[platform]:
                    if times[i] <= time <= times[i] + p.max_wait_s:
                        exits.update((name, i) for name in missing.intersection(following))
    return result


def simulate(
    passages: Passages,
    demand: Demand,
    network,
    lengths: Lengths,
    now: float,
    params: Parameters | None = None,
    context=None,
) -> Snapshot:
    active = DEFAULTS if params is None else params
    p = active.crowding
    result = Snapshot(p)
    if not demand.prepare(now, params=active, context=context):
        return result
    keys = {}
    events = defaultdict(list)
    targets = defaultdict(set)  # destinations possibles depuis chaque quai
    for trip_id, times in passages.trips.items():
        trip = network.trips.get(trip_id)
        if trip is None or trip.route is None or len(trip.route.stops) != len(times):
            continue
        if not demand.tables.get(trip.line_id):
            continue
        route = trip.route
        if id(route) not in keys:
            names = [station_key(network.stop_names[s]) for s, _ in route.stops]
            keys[id(route)] = names
            for i, (stop_id, _) in enumerate(route.stops):
                targets[trip.line_id, stop_id].update(names[i + 1 :])
        # Une course disparue en route ne compte que pour les arrêts déjà desservis.
        last = max(i for i, time in enumerate(times) if time)
        running = times[last] > now
        if last == len(times) - 2:  # sortie du flux juste avant son terminus
            last += 1
        full = complete(times, params=p)
        result.times[trip_id] = full
        result.loads[trip_id] = [0.0] * len(full)
        result.names[trip_id] = keys[id(route)]
        result.boardings[trip_id] = [{} for _ in full]
        result.capacities[trip_id] = capacity(
            lengths.estimate(trip_id, trip),
            params=p,
            vehicle=_line_vehicle(network, trip.line_id),
        )
        for i, time in enumerate(full):
            if time <= now + HORIZON_S and (running or i <= last):
                events[trip.line_id].append((time, trip_id, i))

    changes = change_points(result, targets, network, params=p)

    for line, passing in events.items():
        passing.sort()
        served = {}  # {(quai, destination): dernier passage utile}
        left = {}  # voyageurs laissés à quai selon CAUSES, par (quai, destination)
        patient = {}  # voyageurs qui attendent un tram direct, de même
        changing = defaultdict(float)  # parmi eux, ceux déposés là par un tram qui n'y va pas
        aboard = defaultdict(dict)  # {course: {arrêt de descente: voyageurs}}
        transfers = defaultdict(dict)  # {(course, rang de descente): {destination: selon CAUSES}}
        counted = False

        def arrivals(stop_id, origin, target, time):
            since = served.get((stop_id, target), time - p.first_gap_s)
            since = max(since, time - p.max_wait_s)
            return demand.between(line, origin, target, since, time)

        def queue(stop_id, origin, target, time):
            result = arrivals(stop_id, origin, target, time)
            for waiting in (left, patient):
                if (stop_id, target) in waiting:
                    result = tuple(map(add, waiting[stop_id, target], result))
            return result

        def join(waiting, key, causes):
            waiting[key] = tuple(map(add, waiting.get(key, NOBODY), causes))

        def count_waiting():
            for (l, stop_id), possible in targets.items():
                if l == line and possible:
                    origin = station_key(network.stop_names[stop_id])
                    causes = add_up(queue(stop_id, origin, t, now) for t in possible)
                    refused = sum(sum(left.get((stop_id, t), NOBODY)) for t in possible)
                    changed = sum(changing[stop_id, t] for t in possible)
                    last = max((served.get((stop_id, t), 0) for t in possible)) or None
                    result.waiting[line, stop_id] = sum(causes)
                    result.queues[line, stop_id] = causes, refused, changed, last

        for time, trip_id, i in passing:
            if time > now and not counted:
                count_waiting()
                counted = True
            route = network.trips[trip_id].route
            names = keys[id(route)]
            stop_id, origin = route.stops[i][0], names[i]
            on_board = aboard[trip_id]
            on_board.pop(origin, None)
            for target, causes in transfers.pop((trip_id, i), {}).items():
                join(patient, (stop_id, target), causes)
                changing[stop_id, target] += sum(causes)
            if i == len(names) - 1:
                continue
            if time > now and (line, stop_id) not in result.expected:
                possible = targets[line, stop_id]
                result.expected[line, stop_id] = (
                    time,
                    sum(sum(queue(stop_id, origin, t, time)) for t in possible),
                    sum(changing[stop_id, t] for t in possible),
                )
            ahead = set(names[i + 1 :])
            wanting = {t: queue(stop_id, origin, t, time) for t in ahead}
            exits = changes[trip_id]
            for target in (targets[line, stop_id] & exits.keys()) - ahead:
                if exits[target] <= i:
                    continue  # c'est ici qu'il faut attendre
                new = arrivals(stop_id, origin, target, time)
                wanting[target] = scaled(new, p.short_turn_share)
                join(patient, (stop_id, target), scaled(new, 1 - p.short_turn_share))
            counts = {t: sum(causes) for t, causes in wanting.items()}
            total = sum(counts.values())
            room = max(0.0, result.capacities[trip_id] * p.crush - sum(on_board.values()))
            share = min(1.0, room / total) if total else 1.0
            for target, count in counts.items():
                if count:
                    causes, refused = wanting[target], 0.0
                    exit_at = target
                    if target in ahead:
                        refused = sum(left.pop((stop_id, target), NOBODY))
                        patient.pop((stop_id, target), None)
                        changing.pop((stop_id, target), None)
                    else:
                        exit_at = names[exits[target]]
                        join(transfers[trip_id, exits[target]], target, scaled(causes, share))
                    on_board[exit_at] = on_board.get(exit_at, 0.0) + count * share
                    boarded = result.boardings[trip_id][i]
                    before, refused_before = boarded.get(exit_at, (NOBODY, 0.0))
                    boarded[exit_at] = (
                        tuple(map(add, before, scaled(causes, share))),
                        refused_before + refused * share,
                    )
                    if share < 1:
                        join(left, (stop_id, target), scaled(causes, 1 - share))
                served[stop_id, target] = time
            result.left_behind += total * (1 - share)
            result.loads[trip_id][i] = sum(on_board.values())
        if not counted:
            count_waiting()
    return result


def _valid_lengths(mapping) -> bool:
    return isinstance(mapping, dict) and all(
        isinstance(k, str)
        and isinstance(v, (int, float))
        and not isinstance(v, bool)
        and math.isfinite(v)
        and v > 0
        for k, v in mapping.items()
    )


class Crowding:
    """Niveaux d'affluence (« low », « medium », « high »), ou None quand rien n'est estimable."""

    def __init__(self, demand: Demand):
        self.demand = demand
        self.passages = Passages()
        self.lengths = Lengths()
        self.snapshot = Snapshot()

    def dump(self) -> dict:
        """État minimal en JSON (passages récents et longueurs) ; le Snapshot se recalcule."""
        return {
            "passages": {trip_id: list(times) for trip_id, times in self.passages.trips.items()},
            "lengths": {
                "day": self.lengths.day.isoformat() if self.lengths.day else None,
                "known": dict(self.lengths.known),
                "typical": dict(self.lengths.typical),
            },
        }

    def restore(self, state: dict, now: float) -> None:
        """Charge un état sauvegardé ; ignore sans erreur ce qui est invalide ou d'un autre jour."""
        if not isinstance(state, dict):
            return
        passages = state.get("passages")
        if isinstance(passages, dict):
            trips = {}
            valid = True
            for trip_id, times in passages.items():
                if not isinstance(trip_id, str) or not isinstance(times, list):
                    valid = False
                    break
                if not all(
                    t is None
                    or (isinstance(t, (int, float)) and not isinstance(t, bool) and math.isfinite(t))
                    for t in times
                ):
                    valid = False
                    break
                if any(t and t > now - HISTORY_S for t in times):
                    trips[trip_id] = list(times)
            if valid:
                self.passages.trips = trips

        lengths = state.get("lengths")
        if isinstance(lengths, dict):
            raw_day = lengths.get("day")
            try:
                day = date.fromisoformat(raw_day) if isinstance(raw_day, str) else None
            except ValueError:
                day = None
            if day == service_time(now)[0]:
                known = lengths.get("known")
                typical = lengths.get("typical")
                if _valid_lengths(known) and _valid_lengths(typical):
                    self.lengths.day = day
                    self.lengths.known = dict(known)
                    self.lengths.typical = dict(typical)

    def refresh(
        self,
        trip_updates: dict,
        network,
        event_time,
        lengths: dict,
        now: float,
        params: Parameters | None = None,
        context=None,
    ) -> None:
        self.passages.update(trip_updates, network, event_time, now)
        self.lengths.update(lengths, network, now)
        self.snapshot = simulate(
            self.passages,
            self.demand,
            network,
            self.lengths,
            now,
            params=params,
            context=context,
        )

    def _level(self, trip_id: str, departed: int) -> str | None:
        """Niveau à bord après avoir quitté `departed` arrêts."""
        load = self.snapshot.loads[trip_id][departed - 1] if departed else 0.0
        return level(load / self.snapshot.capacities[trip_id], self.snapshot.params.load_levels)

    def on_board(self, trip_id: str, now: float) -> str | None:
        times = self.snapshot.times.get(trip_id)
        if not times:
            return None
        return self._level(trip_id, sum(time <= now for time in times))

    def why_on_board(self, trip_id: str, network, now: float) -> dict | None:
        """Ce qui remplit la rame : causes et principaux arrêts de montée."""
        times = self.snapshot.times.get(trip_id)
        if not times or trip_id not in network.trips:
            return None
        departed = sum(time <= now for time in times)
        names = self.snapshot.names[trip_id]
        parts, refused, stops = [], 0.0, []
        for i, boarded in enumerate(self.snapshot.boardings[trip_id][:departed]):
            gone = set(names[i + 1 : departed])
            still = [part for target, part in boarded.items() if target not in gone]
            parts += [causes for causes, _ in still]
            refused += sum(count for _, count in still)
            stops.append((sum(sum(causes) for causes, _ in still), i))
        route = network.trips[trip_id].route
        causes = add_up(parts)
        return {
            **explanation(causes, refused, self.snapshot.capacities[trip_id]),
            "length": self.length(trip_id, network),
            "stops": [
                {
                    "name": network.stop_names[route.stops[i][0]],
                    "percent": round(100 * count / sum(causes)),
                }
                for count, i in sorted(stops, reverse=True)[:MAIN_STOPS]
                if count > 0
            ],
        }

    def on_arrival(self, trip_id: str, network, stop_ids: set) -> str | None:
        """Niveau dans la rame quand elle arrivera à l'un de ces quais."""
        if trip_id not in self.snapshot.times or trip_id not in network.trips:
            return None
        stops = network.trips[trip_id].route.stops
        index = next((i for i, (stop_id, _) in enumerate(stops) if stop_id in stop_ids), None)
        return None if index is None else self._level(trip_id, index)

    def length(self, trip_id: str, network) -> float | None:
        """Longueur de la rame qui fera cette course, quand elle est connue."""
        trip = network.trips.get(trip_id)
        return self.lengths.of(trip_id, trip) if trip and trip.route else None

    def platforms(self, station, network, now: float) -> list:
        """Attente sur chaque quai de tram, avec les destinations des prochains trams."""
        coming = defaultdict(dict)  # {(ligne, quai): {terminus: (heure, destination affichée)}}
        for trip_id, times in self.snapshot.times.items():
            trip = network.trips.get(trip_id)
            if trip is None or trip.route is None:
                continue
            for (stop_id, _), time in zip(trip.route.stops[:-1], times):
                key = (trip.line_id, stop_id)
                if stop_id in station.stop_ids and time > now:
                    end = trip.route.stops[-1][0]
                    upcoming = (time, trip.headsign or "")
                    coming[key][end] = min(coming[key].get(end, upcoming), upcoming)
        p = self.snapshot.params
        result = []
        for (line, stop_id), headsigns in sorted(coming.items()):
            if (line, stop_id) in self.snapshot.waiting:
                causes, refused, changed, last = self.snapshot.queues[line, stop_id]
                full = max(p.busy_platform, sum(causes))
                following = None  # au-delà de l'horizon de la simulation
                if (line, stop_id) in self.snapshot.expected:
                    time, expected, dropped = self.snapshot.expected[line, stop_id]
                    scale = 100 / max(p.busy_platform, expected)
                    following = {
                        "time": time,
                        "index": round(expected * scale),
                        "changing": round(dropped * scale),
                    }
                result.append(
                    {
                        "line": line,
                        "stop": stop_id,
                        "headsign": " / ".join(name for _, name in sorted(headsigns.values())),
                        "crowding": level(sum(causes), p.platform_levels),
                        # Un soir de match, l'indice plafonne à 100 : seules les parts comptent.
                        "why": {
                            **explanation(causes, refused, full),
                            "changing": round(100 * changed / full),
                            "last": last,
                            "next": following,
                        },
                    }
                )
        return result
