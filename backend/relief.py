"""La journée en relief : flux estimé sur chaque tronçon de tram et activité de chaque arrêt."""

from collections import defaultdict
from datetime import date

from .motion import Route
from .parameters import RidershipParams
from .ridership import BANDS, Ridership, station_key


def hourly(counts: list, factors: tuple) -> list:
    """Voyageurs par heure dans chaque tranche, tous motifs, à une date donnée."""
    return [
        max(0.0, sum(n * k for n, k in zip(band, factors))) / (end - start)
        for start, end, *band in zip(BANDS, BANDS[1:], *counts)
    ]


def geometry(route: Route, start: float, end: float) -> list:
    """Morceau de voie entre deux distances."""

    def at(distance):
        # Un arrêt au-delà du bout de la voie se projette parfois un peu après sa fin.
        distance = min(distance, track.starts[-1])
        i = next(i for i, s in enumerate(track.starts[1:]) if s >= distance)
        span = track.starts[i + 1] - track.starts[i]
        share = (distance - track.starts[i]) / span if span else 0
        pairs = zip(track.points[i], track.points[i + 1])
        return [round(a + (b - a) * share, 6) for a, b in pairs]

    track = route.track
    inner = [p for p, s in zip(track.points, track.starts) if start < s < end]
    return [at(start), *inner, at(end)]


def relief(
    network,
    ridership: Ridership,
    day: date,
    params: RidershipParams | None = None,
) -> dict:
    """Indices de 0 à 100, où 100 est le tronçon (ou l'arrêt) le plus chargé de la journée."""
    factors = tuple(
        a * b
        for a, b in zip(
            ridership.day_factors(day, params=params),
            ridership.season_factors(day, params=params),
        )
    )
    routes = defaultdict(dict)  # {ligne: {suite d'arrêts: parcours}}
    for trip in network.trips.values():
        if trip.route:
            names = tuple(station_key(network.stop_names[s]) for s, _ in trip.route.stops)
            routes[trip.line_id].setdefault(names, trip.route)

    empty = [0.0] * (len(BANDS) - 1)
    sections, flows = {}, defaultdict(lambda: defaultdict(lambda: list(empty)))
    activity = defaultdict(lambda: defaultdict(lambda: list(empty)))

    def add(target, values):
        target[:] = map(sum, zip(target, values))

    for line, patterns in routes.items():
        ways = {}  # {(départ, arrivée): tronçons du parcours le plus court}
        for names, route in patterns.items():
            steps = list(zip(names, names[1:]))
            keys = [tuple(sorted(step)) for step in steps]
            for i, key in enumerate(keys):
                if key not in sections:
                    (_, start), (_, end) = route.stops[i : i + 2]
                    ids = [route.stops[j][0] for j in (i, i + 1)]
                    sections[key] = {
                        "from": network.stop_names[ids[0]],
                        "to": network.stop_names[ids[1]],
                        "ends": list(steps[i]),
                        "path": geometry(route, start, end),
                    }
                flows[key][line]  # un tronçon desservi existe même sans voyageur
            for i, origin in enumerate(names):
                for j in range(i + 1, len(names)):
                    pair = origin, names[j]
                    if pair not in ways or len(ways[pair]) > j - i:
                        ways[pair] = keys[i:j]
        for origin, target, counts in ridership.trips.get(line, ()):
            if (origin, target) in ways:
                rates = hourly(counts, factors)
                add(activity[origin][line], rates)
                add(activity[target][line], rates)
                for key in ways[origin, target]:
                    add(flows[key][line], rates)

    def scaled(groups):
        peak = max((max(map(sum, zip(*lines.values()))) for lines in groups.values()), default=0)
        return {
            key: {line: [round(100 * v / (peak or 1), 1) for v in values] for line, values in lines.items()}
            for key, lines in groups.items()
        }

    flows, activity = scaled(flows), scaled(activity)
    stops = {}
    for station in network.stations.values():
        key = station_key(station.name)
        if key in activity and key not in stops:
            stops[key] = {"name": station.name, "lat": station.lat, "lon": station.lon}
    return {
        "date": day.isoformat(),
        "day": ridership.day_name(day),
        "bands": BANDS,
        "sections": [{**section, "lines": flows[key]} for key, section in sections.items()],
        "stops": [{"id": key, **stop, "lines": activity[key]} for key, stop in stops.items()],
    }
