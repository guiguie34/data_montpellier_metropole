"""Relève les quais et abris de tram d'OpenStreetMap pour la maquette 3D.

    uv run --group maquette python -m tools.build_stations

Écrit web/maquette/stations.json (ODbL). Chaque quai est recalé sur la voie où circulent nos rames,
pour qu'elles ne le mordent pas. Un arrêt sans quai connu reçoit un quai droit de longueur courante.
"""

import json
import math
from pathlib import Path

import numpy as np

from tools.build_model import CACHE, fetch, lambert, tram_paths

OUT = Path(__file__).resolve().parent.parent / "web" / "maquette" / "stations.json"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
QUERY = """[out:json][timeout:60][bbox:43.50,3.65,43.75,4.08];(
way["railway"="platform"];way["public_transport"="platform"]["tram"="yes"];node["railway"="tram_stop"];
nwr["amenity"="shelter"]["shelter_type"="public_transport"];);out tags geom;"""
EDGE = 1.5  # m, de l'axe de la voie au bord du quai
WIDTH = 3.0  # m, quai dont seul le bord est connu
LENGTH = 42  # m, quai inconnu
STEP = 6  # m, entre deux points d'un bord de quai
NEAR = 7  # m, au-delà ce n'est pas un quai de tram


class Tracks:
    """Voies de tram, en segments."""

    def __init__(self, lines):
        parts, self.lines = [], []
        for line in lines:
            for path in line["paths"]:
                points = np.column_stack(lambert(*np.array(path, float).T))
                points = points[np.r_[True, np.hypot(*np.diff(points, axis=0).T) > 0.1]]
                parts.append(np.hstack([points[:-1], points[1:]]))
                self.lines += [line["id"]] * (len(points) - 1)
        whole = np.vstack(parts)
        self.start, self.way = whole[:, :2], whole[:, 2:] - whole[:, :2]
        self.long = np.hypot(*self.way.T)
        self.lines = np.array(self.lines)

    def feet(self, point):
        share = np.clip(((point - self.start) * self.way).sum(1) / self.long**2, 0, 1)
        foot = self.start + self.way * share[:, None]
        return foot, np.hypot(*(point - foot).T)

    def nearest(self, point):
        """Distance, pied sur la voie et direction de la voie."""
        foot, far = self.feet(np.asarray(point, float))
        best = far.argmin()
        return far[best], foot[best], self.way[best] / self.long[best]

    def serving(self, point, reach):
        far = self.feet(np.asarray(point, float))[1]
        return sorted(set(self.lines[far < reach]))


def left(way):
    return np.array([-way[1], way[0]])


def resample(points, step=STEP):
    along = np.r_[0, np.cumsum(np.hypot(*np.diff(points, axis=0).T))]
    wanted = np.linspace(0, along[-1], max(2, round(along[-1] / step) + 1))
    return np.column_stack([np.interp(wanted, along, points[:, i]) for i in (0, 1)])


def from_edge(points, tracks):
    """Quai connu par son bord : bande parallèle à la voie, moins large si une autre voie suit."""
    points = resample(points)
    _, foot, way = tracks.nearest(points[len(points) // 2])
    side = np.sign(np.dot(points[len(points) // 2] - foot, left(way))) or 1
    # Largeur libre avant la voie d'en face.
    wide = WIDTH
    for reach in np.arange(EDGE + 1, EDGE + WIDTH + EDGE, 0.25):
        spot = foot + side * left(way) * reach
        if tracks.nearest(spot)[0] < reach - 0.6:
            wide = min(WIDTH, max(1.6, 2 * (reach - EDGE) - 0.5))
            break
    inner, outer = [], []
    for point in points:
        _, foot, own = tracks.nearest(point)
        own = own if np.dot(own, way) > 0 else -own
        inner.append(foot + side * left(own) * EDGE)
        outer.append(foot + side * left(own) * (EDGE + wide))
    return np.array(inner), np.array(outer)


def from_area(points, tracks):
    """Quai connu en entier : ses deux longs côtés, écartés de la voie s'ils la mordent."""
    centre = points[:-1].mean(0)
    way = tracks.nearest(centre)[2]
    along, across = (points[:-1] - centre) @ way, (points[:-1] - centre) @ left(way)
    closest = centre - tracks.nearest(centre)[1]
    side = -1 if np.dot(closest, left(way)) > 0 else 1  # côté de la voie, vu du quai
    ring = points[:-1]
    # Le contour est coupé à ses deux bouts : un côté vers la voie, un côté opposé.
    first, last = along.argmin(), along.argmax()
    order = [(first + i) % len(ring) for i in range(len(ring))]
    cut = order.index(last)
    one, two = ring[order[: cut + 1]], ring[[first, *order[cut:][::-1]]]
    mean = [np.mean([across[order[i]] for i in part]) for part in (range(cut + 1), range(cut, len(order)))]
    inner, outer = (one, two) if (mean[0] > mean[1]) == (side > 0) else (two, one)
    inner, outer = resample(inner), resample(outer)
    count = max(len(inner), len(outer))
    inner, outer = (resample(p, np.hypot(*np.diff(p, axis=0).T).sum() / (count - 1)) for p in (inner, outer))
    for part in (inner, outer):
        for i, point in enumerate(part):
            far, foot, own = tracks.nearest(point)
            if far < EDGE:
                away = np.dot(centre - foot, left(own))
                part[i] = foot + np.sign(away) * left(own) * EDGE
    return inner, outer


def straight(stop, tracks):
    """Quai supposé, du côté opposé à l'autre voie."""
    _, foot, way = tracks.nearest(stop)
    free = [tracks.nearest(foot + side * left(way) * 4.5)[0] for side in (1, -1)]
    side = 1 if free[0] >= free[1] else -1
    spots = [tracks.nearest(foot + way * t)[1:] for t in np.linspace(-LENGTH / 2, LENGTH / 2, 8)]
    turned = [(p, w if np.dot(w, way) > 0 else -w) for p, w in spots]
    return tuple(np.array([p + side * left(w) * d for p, w in turned]) for d in (EDGE, EDGE + WIDTH))


def box(points):
    """Centre, angle, longueur et profondeur d'un abri dessiné au sol."""
    sides = np.diff(points, axis=0)
    way = sides[np.hypot(*sides.T).argmax()]
    way = way / np.hypot(*way)
    u, v = points @ way, points @ left(way)
    centre = way * (u.min() + u.max()) / 2 + left(way) * (v.min() + v.max()) / 2
    return centre, math.atan2(way[1], way[0]), np.ptp(u), np.ptp(v)


def main():
    cache = CACHE / "stations.json"
    if not cache.exists():
        found = fetch(OVERPASS_URL, {"data": QUERY})
        json.loads(found)
        cache.write_bytes(found)
    things = json.loads(cache.read_text())["elements"]
    tracks = Tracks(tram_paths())

    platforms, stops, shelters = [], [], []
    for thing in things:
        tags = thing.get("tags", {})
        if thing["type"] == "node":
            spot = np.array(lambert(thing["lon"], thing["lat"]), float)
            if tags.get("railway") == "tram_stop":
                stops.append((spot, tags.get("name", "")))
            continue
        if "geometry" not in thing:
            continue
        points = np.column_stack(lambert(*np.array([[p["lon"], p["lat"]] for p in thing["geometry"]]).T))
        if tags.get("amenity") == "shelter":
            if len(points) > 3:
                shelters.append(box(points))
            continue
        closed = np.allclose(points[0], points[-1])
        if tracks.nearest(points[:-1].mean(0))[0] > NEAR:
            continue
        inner, outer = (from_area if closed and len(points) > 4 else from_edge)(points, tracks)
        platforms.append({"name": tags.get("name", ""), "inner": inner, "outer": outer, "known": True})

    for spot, name in stops:
        far, foot, _ = tracks.nearest(spot)
        if far > NEAR:
            continue
        if not any(np.hypot(*(np.vstack([p["inner"], p["outer"]]) - foot).T).min() < 12 for p in platforms):
            inner, outer = straight(spot, tracks)
            platforms.append({"name": name, "inner": inner, "outer": outer, "known": False})

    # Un abri n'appartient qu'à un quai, le plus proche.
    roofs = [[] for _ in platforms]
    for shelter in shelters:
        gaps, reach = [], []
        for platform in platforms:
            inner, outer = platform["inner"], platform["outer"]
            gaps.append(np.hypot(*(np.vstack([inner, outer, (inner + outer) / 2]) - shelter[0]).T).min())
            reach.append(max(3.2, np.hypot(*(inner - outer).T).max() / 2))
        best = int(np.argmin(gaps))
        if gaps[best] < reach[best]:
            roofs[best].append(shelter)

    written = []
    for platform, covers in zip(platforms, roofs):
        inner, outer = platform["inner"], platform["outer"]
        length = np.hypot(*np.diff(inner, axis=0).T).sum()
        if not 15 < length < 115:  # trop long : quai de bus voisin des voies
            continue
        middle = (inner.mean(0) + outer.mean(0)) / 2
        name = platform["name"] or min(stops, key=lambda s: np.hypot(*(s[0] - middle)))[1]
        abris = [
            [round(float(c[0]), 2), round(float(c[1]), 2), round(math.degrees(a), 1), round(float(l), 1), round(float(max(d, 1.2)), 1)]
            for c, a, l, d in covers
        ]
        written.append({
            "name": name, "lines": tracks.serving(middle, 12), "known": platform["known"],
            "inner": np.round(inner, 2).tolist(), "outer": np.round(outer, 2).tolist(), "shelters": abris,
        })
    OUT.write_text("[\n" + ",\n".join(json.dumps(w, ensure_ascii=False, separators=(",", ":")) for w in written) + "\n]\n")
    supposed = sum(not w["known"] for w in written)
    print(f"{len(written)} quais dont {supposed} supposés, {sum(len(w['shelters']) for w in written)} abris, "
          f"{len({w['name'] for w in written})} stations, {OUT.stat().st_size // 1024} Ko")


if __name__ == "__main__":
    main()
