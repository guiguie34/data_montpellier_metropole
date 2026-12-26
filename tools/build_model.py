"""Prépare la maquette 3D de la métropole de Montpellier affichée par /maquette/.

Entrées, toutes en données ouvertes :
- bâtiments 3D 2020 de la Métropole (CityGML LoD 2.2, ODbL), vraies formes de toits ;
- LiDAR HD de l'IGN : altitude du sol, de la surface et hauteur de la végétation ;
- photo aérienne de l'IGN, en couleurs et en infrarouge (pour reconnaître les arbres) ;
- lampadaires de la Métropole, pour éclairer la nuit aux bons endroits ;
- espèce des arbres publics (Métropole) et commerces (OpenStreetMap) ;
- eau et ponts de la BD TOPO : le relief du sol les ignore, il faut les remonter.

Lancer : uv run --group maquette python -m tools.build_model
Tous les quartiers prennent quelques heures ; relancer la commande reprend là où elle s'est arrêtée.
Avec --centre, seul le centre-ville est construit, en quelques minutes.
"""

import argparse
import functools
import gzip
import http.client
import io
import json
import math
import pickle
import re
import shutil
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path

import mapbox_earcut as earcut
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, signal, spatial

from backend.gtfs import load_network
from backend.sources import GTFS_URL, TRAM_TRACKS_URL
from tools import model_light

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "maquette"
TILES = ROOT / "web" / "maquette" / "tiles"
BUILDINGS_URL = (
    "https://data.montpellier3m.fr/sites/default/files/ressources/MMM_MMM_Bat3D.zip"
)
TREES_URL = "https://data.montpellier3m.fr/sites/default/files/ressources/MMM_MTP_Arbres.json"
LAMPS_URL = (
    "https://data.montpellier3m.fr/sites/default/files/ressources/MMM_MMM_EclairagePublic.json"
)
TOWNS_URL = "https://geo.api.gouv.fr/epcis/243400017/communes?fields=nom,mairie"
WMS_URL = "https://data.geopf.fr/wms-r/wms"
WFS_URL = "https://data.geopf.fr/wfs/ows"
PHOTO = "HR.ORTHOIMAGERY.ORTHOPHOTOS"
INFRARED = "ORTHOIMAGERY.ORTHOPHOTOS.IRC.2024"
LIDAR = "IGNF_LIDAR-HD_{}_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
AGENT = {"User-Agent": "transit-research/1.0"}

# La métropole est découpée en quartiers de 3 km × 2 km, eux-mêmes en tuiles carrées. Le quartier
# (0, 0) est le centre-ville ; les autres sont repérés par leur rang vers l'est et vers le nord.
TILE = 256
COLUMNS, ROWS = 12, 8
CENTRE = 769_536, 6_278_272  # coin sud-ouest du centre-ville, en Lambert 93
MONUMENTS = ROOT / "web" / "maquette" / "monuments.json"  # modélisés à la main dans la page
FEWEST = 20  # bâtiments ; en dessous, un quartier reste dans le décor lointain
NEW_AREA = 40  # m² ; en dessous, un bâtiment récent de la BD TOPO est ignoré (abris, garages)
WORKERS = 2  # quartiers calculés en même temps, environ 2 Go de mémoire chacun
FAR = 6_144  # le décor lointain dépasse d'autant de chaque côté
FAR_STEP = 128


def select(east, north):
    """Fixe le quartier en cours : son emprise, ses téléchargements et ses fichiers."""
    global WEST, SOUTH, EAST, NORTH, WORK, OUT
    WEST, SOUTH = CENTRE[0] + east * COLUMNS * TILE, CENTRE[1] + north * ROWS * TILE
    EAST, NORTH = WEST + COLUMNS * TILE, SOUTH + ROWS * TILE
    WORK = CACHE / "quartiers" / f"{east}_{north}"
    OUT = TILES / f"{east}_{north}"


select(0, 0)

UNIT = 0.02  # m ; les coordonnées des bâtiments sont des entiers de 2 cm
FACE_SIZES = (6, 3)  # m² ; faces gardées de très loin, puis de loin
GROUND_STEP = 2  # m entre deux points du sol
GROUND_ERROR = 0.2  # m ; écart accepté en simplifiant le sol
MAX_PIXELS = 4096
PHOTO_SUN = (110, 50)  # azimut et hauteur du soleil sur la photo, mesurés sur ses ombres
RAIL_STEP = 5  # m entre deux points du profil des voies


# ---------- Téléchargements ----------


def fetch(url: str, params: dict | None = None) -> bytes:
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=90) as r:
                return r.read()
        except (OSError, http.client.HTTPException):  # dont une réponse coupée en route
            if attempt == 3:
                raise
            time.sleep(2 * attempt + 1)
    raise AssertionError


def wms(layer, box, size, image_format) -> bytes:
    return fetch(WMS_URL, {
        "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap", "STYLES": "",
        "CRS": "EPSG:2154", "LAYERS": layer, "BBOX": ",".join(map(str, box)),
        "WIDTH": size[0], "HEIGHT": size[1], "FORMAT": image_format,
    })


def heights(name, layer, box, step):
    """Altitudes aux nœuds d'une grille ; première ligne au sud."""
    cache = WORK / f"{name}.npy"
    if cache.exists():
        return np.load(cache)
    west, south, east, north = box
    columns, rows = round((east - west) / step) + 1, round((north - south) / step) + 1
    grid = np.empty((rows, columns), np.float32)
    for top in range(0, rows, MAX_PIXELS):
        for left in range(0, columns, MAX_PIXELS):
            wide, high = min(MAX_PIXELS, columns - left), min(MAX_PIXELS, rows - top)
            # Demi-pas de décalage : le centre des pixels tombe sur les nœuds.
            corner = (west + (left - 0.5) * step, south + (top - 0.5) * step)
            part = (*corner, corner[0] + wide * step, corner[1] + high * step)
            data = wms(layer, part, (wide, high), "image/x-bil;bits=32")
            block = np.frombuffer(data, "<f4").reshape(high, wide)
            grid[top:top + high, left:left + wide] = block[::-1]
    WORK.mkdir(parents=True, exist_ok=True)
    np.save(cache, grid)
    return grid


def photo(name, layer, box, size, image_format="image/jpeg") -> Image.Image:
    cache = WORK / "photos" / f"{name}.jpg"
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(wms(layer, box, size, image_format))
    return Image.open(cache).convert("RGB")


def topography(name, layer) -> list:
    """Objets surfaciques de la BD TOPO : [(nature, contour)]."""
    cache = WORK / f"{name}.json"
    if not cache.exists():
        cache.write_bytes(fetch(WFS_URL, {
            "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
            "TYPENAMES": f"BDTOPO_V3:{layer}", "SRSNAME": "EPSG:2154",
            "OUTPUTFORMAT": "application/json",
            "BBOX": f"{WEST},{SOUTH},{EAST},{NORTH},EPSG:2154",
        }))
    shapes = []
    for feature in json.loads(cache.read_text())["features"]:
        geometry = feature["geometry"]
        parts = geometry["coordinates"]
        shapes += [(feature["properties"].get("nature"), part[0]) for part in ([parts] if geometry["type"] == "Polygon" else parts)]
    return shapes


# ---------- Bâtiments ----------

TOKENS = re.compile(
    r"<bldg:(Roof|Wall|Ground|OuterCeiling|OuterFloor)Surface[ >]|<gml:(exterior|interior)>"
    r"|<gml:posList[^>]*>([^<]+)"
)
END = b"cityObjectMember>"  # avec ou sans préfixe « core: » selon les lots


def parse_building(text: str) -> list:
    """Surfaces d'un bâtiment : (genre, [contour, trous...])."""
    surfaces, kind, hole = [], "Unknown", False
    for surface, ring, points in TOKENS.findall(text):
        if surface:
            kind = surface
        elif ring:
            hole = ring == "interior"
        else:
            contour = np.array(points.split(), float).reshape(-1, 3)[:-1]
            if hole and surfaces:
                surfaces[-1][1].append(contour)
            else:
                surfaces.append((kind, [contour]))
    return surfaces


def block_of(x, y):
    return int((x - CENTRE[0]) // (COLUMNS * TILE)), int((y - CENTRE[1]) // (ROWS * TILE))


def split_batch(name: str) -> None:
    """Range les bâtiments d'un lot par quartier, selon leur centre. Lu au fil de l'eau : 500 Mo."""
    found = {}
    with zipfile.ZipFile(CACHE / "Bat3D.zip") as outer, outer.open(name) as inner:
        with zipfile.ZipFile(inner) as batch, batch.open(batch.infolist()[0]) as gml:
            rest = b""
            while chunk := gml.read(1 << 23):
                *members, rest = (rest + chunk).split(END)
                for member in members:
                    if b"<gml:posList" not in member:
                        continue
                    surfaces = parse_building(member.decode())
                    if surfaces:
                        points = np.concatenate([r[0] for _, r in surfaces])
                        found.setdefault(block_of(*(points.min(0) + points.max(0))[:2] / 2), []).append(surfaces)
    label = re.sub(r"[^A-Za-z0-9]+", "-", name)
    for (east, north), city in found.items():
        folder = CACHE / "batiments" / f"{east}_{north}"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{label}.pickle").write_bytes(pickle.dumps(city))


def blocks() -> list:
    """Quartiers assez bâtis, du plus proche au plus éloigné du centre."""
    index = CACHE / "batiments" / "index.json"
    if not index.exists():
        source = CACHE / "Bat3D.zip"
        if not source.exists():
            source.write_bytes(fetch(BUILDINGS_URL))
        with zipfile.ZipFile(source) as archive:
            names = [n for n in archive.namelist() if re.match(r"Batch\d+_", n)]
        with Pool(4) as pool:
            pool.map(split_batch, names, chunksize=1)
        counts = {
            folder.name: sum(len(pickle.loads(part.read_bytes())) for part in folder.glob("*.pickle"))
            for folder in index.parent.iterdir() if folder.is_dir()
        }
        index.write_text(json.dumps(counts))
    kept = [tuple(map(int, name.split("_"))) for name, n in json.loads(index.read_text()).items() if n >= FEWEST]
    return sorted(kept, key=lambda b: math.hypot(b[0] * COLUMNS, b[1] * ROWS))


def buildings() -> list:
    """Bâtiments du quartier en cours."""
    blocks()
    folder = CACHE / "batiments" / OUT.name
    return [b for part in sorted(folder.glob("*.pickle")) for b in pickle.loads(part.read_bytes())]


def extrude(rings, foot, top) -> list:
    """Volume simple, à toit plat, sous le même format que les bâtiments de la Métropole."""
    surfaces, level = [], []
    for rank, ring in enumerate(rings):
        flat = np.asarray(ring, float)[:-1, :2]
        x, y = (flat - flat[0]).T
        turns_left = (x * np.roll(y, -1) - np.roll(x, -1) * y).sum() > 0
        if turns_left != (rank == 0):  # murs tournés vers l'extérieur, et vers le vide des cours
            flat = flat[::-1]
        level.append(np.column_stack([flat, np.full(len(flat), top)]))
        for a, b in zip(flat, np.roll(flat, -1, axis=0)):
            if np.hypot(*(b - a)) > 0.05:
                surfaces.append(("Wall", [np.array([[*a, foot], [*b, foot], [*b, top], [*a, top]])]))
    base = [ring * [1, 1, 0] + [0, 0, foot] for ring in level]
    return [("Ground", [ring[::-1] for ring in base]), ("Roof", level), *surfaces]


def newer(city) -> list:
    """Bâtiments de la BD TOPO absents des données de la Métropole, qui datent de 2020."""
    cache = WORK / "batiments-ign.json"
    if not cache.exists():
        features = []
        while True:
            page = json.loads(fetch(WFS_URL, {
                "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
                "TYPENAMES": "BDTOPO_V3:batiment", "SRSNAME": "EPSG:2154", "SORTBY": "cleabs",
                "OUTPUTFORMAT": "application/json", "COUNT": 5000, "STARTINDEX": len(features),
                "BBOX": f"{WEST},{SOUTH},{EAST},{NORTH},EPSG:2154",
            }))["features"]
            features += page
            if len(page) < 5000:
                break
        WORK.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(features))
    size = (round(EAST - WEST), round(NORTH - SOUTH))
    known = mask_of([r[0] for b in city for kind, r in b if kind in ("Ground", "Roof")], 1, size)
    added = []
    for feature in json.loads(cache.read_text()):
        facts, geometry = feature["properties"], feature["geometry"]
        height, foot = facts.get("hauteur"), facts.get("altitude_minimale_sol")
        if facts.get("construction_legere") or foot is None or (height or 0) < 2.5:
            continue
        parts = geometry["coordinates"]
        for rings in [parts] if geometry["type"] == "Polygon" else parts:
            outline = np.asarray(rings[0], float)[:, :2]
            low, high = outline.min(0), outline.max(0)
            middle = (low + high) / 2
            if not (WEST <= middle[0] < EAST and SOUTH <= middle[1] < NORTH):
                continue
            left, bottom = np.maximum(np.floor(low - [WEST, SOUTH]), 0).astype(int)
            right, top = np.ceil(high - [WEST, SOUTH]).astype(int) + 1
            here = Image.new("1", (int(right - left), int(top - bottom)))
            ImageDraw.Draw(here).polygon([tuple(q) for q in outline - [WEST + left, SOUTH + bottom]], fill=1)
            here = np.asarray(here)[:size[1] - bottom, :size[0] - left]
            covered = known[bottom:bottom + here.shape[0], left:left + here.shape[1]]
            if here.sum() < NEW_AREA or (here & covered).sum() > 0.3 * here.sum():
                continue
            added.append(extrude(rings, foot - 1, foot + height))
    return added


@functools.cache
def monuments() -> list:
    """Lus une fois par quartier : le fichier peut être modifié pendant une longue construction."""
    return json.loads(MONUMENTS.read_text())


def replaced(rings) -> bool:
    """Vrai si la surface est remplacée par un monument modélisé à la main.

    On trie par surface : un même « bâtiment » des données réunit parfois un monument et ses voisins.
    """
    ring = rings[0][:, :2]
    middle = (ring.min(0) + ring.max(0)) / 2
    for monument in monuments():
        angle = math.radians(monument["turn"])
        x, y = middle - monument["place"]
        u, v = x * math.cos(angle) + y * math.sin(angle), y * math.cos(angle) - x * math.sin(angle)
        a = np.array(monument["outline"])
        b = np.roll(a, -1, axis=0)
        crossed = (a[:, 1] > v) != (b[:, 1] > v)
        with np.errstate(divide="ignore", invalid="ignore"):
            side = u < (b[:, 0] - a[:, 0]) * (v - a[:, 1]) / (b[:, 1] - a[:, 1]) + a[:, 0]
        if (crossed & side).sum() % 2:
            return True
    return False


def touches(wall, roofs) -> bool:
    """Vrai si le milieu du mur, vu du ciel, est sur le bord d'un de ces toits."""
    ring = wall[0][:, :2]
    middle = (ring.min(0) + ring.max(0)) / 2
    for roof in roofs:
        for edge in roof:
            a = edge[:, :2]
            way = np.roll(a, -1, axis=0) - a
            along = np.clip(((middle - a) * way).sum(1) / np.maximum((way**2).sum(1), 1e-9), 0, 1)
            if np.hypot(*(a + way * along[:, None] - middle).T).min() < 0.3:
                return True
    return False


def left_standing(surfaces) -> list:
    """Ce qui reste d'un bâtiment une fois les monuments posés.

    Un mur situé juste sur leur contour est retiré ou non au hasard des arrondis. Il s'en va s'il ne
    borde que des toits remplacés, et le bâtiment entier quand presque tout son toit l'est.
    """
    gone = [replaced(rings) for _, rings in surfaces]
    if not any(gone):
        return surfaces
    lost, roofs = ([r for (kind, r), out in zip(surfaces, gone) if kind == "Roof" and out == wanted] for wanted in (True, False))
    if lost and len(roofs) <= 0.15 * (len(lost) + len(roofs)):
        return []
    return [
        (kind, rings) for (kind, rings), out in zip(surfaces, gone)
        if not out and not (kind == "Wall" and touches(rings, lost) and not touches(rings, roofs))
    ]


def check_coverage(city, canopy):
    """Signale les tuiles où le LiDAR voit des volumes mais où aucun bâtiment n'a été lu."""
    counts = np.zeros((ROWS, COLUMNS), int)
    for surfaces in city:
        x, y = surfaces[0][1][0][0][:2]
        row, column = int((y - SOUTH) // TILE), int((x - WEST) // TILE)
        if 0 <= row < ROWS and 0 <= column < COLUMNS:
            counts[row, column] += 1
    side = 2 * TILE
    for row, column in zip(*np.nonzero(counts < 5)):
        tall = canopy[row * side:(row + 1) * side, column * side:(column + 1) * side] > 4
        print(f"  Tuile {column}-{row} : {counts[row, column]} bâtiments, {tall.mean():.0%} de volumes")


def newell(ring):
    after = np.roll(ring, -1, 0)
    normal = np.cross(ring - ring[0], after - ring[0]).sum(0)
    return normal


def triangles(rings, normal):
    """Découpe un polygone plan en triangles tournés du côté de sa normale."""
    axis = int(np.argmax(np.abs(normal)))
    flat = np.concatenate(rings)
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    corners = earcut.triangulate_float64(np.delete(flat, axis, 1), ends).reshape(-1, 3)
    if not len(corners):
        return flat, corners
    a, b, c = (flat[corners[:, i]] for i in range(3))
    flipped = np.cross(b - a, c - a) @ normal < 0
    corners[flipped] = corners[flipped][:, ::-1]
    return flat, corners


def mesh_building(surfaces, origin, seed):
    """Sommets et triangles d'un bâtiment.

    Sommet : x, hauteur, -y, pied du bâtiment | position sur le mur, longueur, bas, haut du mur
    (entiers de 2 cm) | normale, puis graine et type du bâtiment (octets).
    """
    base = min(ring[:, 2].min() for _, (ring, *_) in surfaces)
    prepared, pitched, flat_area = [], 0.0, 0.0
    for kind, rings in surfaces:
        if kind == "Ground":
            continue
        normal = newell(rings[0])
        area = np.linalg.norm(normal)
        if area < 0.06:
            continue
        normal /= area
        if kind == "Unknown":
            if normal[2] < -0.9:
                continue
            kind = "Roof" if normal[2] > 0.2 else "Wall"
        if kind == "Roof":
            if normal[2] > 0.985:
                flat_area += area
            else:
                pitched += area
        prepared.append((rings, normal, area / 2))
    modern = flat_area > pitched
    code = seed % 128 + (128 if modern else 0)
    shapes, sides, corners, areas, count = [], [], [], [], 0
    for rings, normal, area in prepared:
        flat, faces = triangles(rings, normal)
        if not len(faces):
            continue
        wall = np.zeros((len(flat), 4))
        if abs(normal[2]) < 0.2:
            along = np.array([-normal[1], normal[0]]) / math.hypot(*normal[:2])
            place = flat[:, :2] @ along
            wall[:, 0] = place - place.min()
            wall[:, 1] = np.ptp(place)
            wall[:, 2] = flat[:, 2].min() - base
            wall[:, 3] = flat[:, 2].max() - base
        shape = np.column_stack([
            flat[:, 0] - origin[0], flat[:, 2], origin[1] - flat[:, 1],
            np.full(len(flat), base), wall,
        ])
        shapes.append(np.round(shape / UNIT))
        side = np.round(127 * np.array([normal[0], normal[2], -normal[1]])).astype(np.int8)
        sides.append(np.tile(np.append(side.view(np.uint8), np.uint8(code)), (len(flat), 1)))
        corners.append(faces.astype(np.uint32) + count)
        areas.append(np.full(len(faces), area))
        count += len(flat)
    if not count:
        return None
    return np.concatenate(shapes), np.concatenate(sides), np.concatenate(corners), np.concatenate(areas)


# ---------- Sol ----------


def fill(grid):
    """Remplace les trous du relevé par le point connu le plus proche."""
    missing = ~np.isfinite(grid) | (grid < -50) | (grid > 1000)
    if not missing.any():
        return grid
    nearest = ndimage.distance_transform_edt(missing, return_distances=False, return_indices=True)
    return grid[tuple(nearest)]


def mask_of(shapes, step, size):
    image = Image.new("1", size)
    draw = ImageDraw.Draw(image)
    for ring in shapes:
        draw.polygon([((p[0] - WEST) / step, (p[1] - SOUTH) / step) for p in ring], fill=1)
    return np.array(image)


@functools.cache
def halvings(size):
    """Triangles rectangles isocèles d'un carré, coupés en deux jusqu'au pas de la grille.

    Un niveau par taille, du plus grand au plus petit : sommets a et b, angle droit c, milieu de ab.
    """
    level = np.array([[[0, 0], [size, size], [size, 0]], [[size, size], [0, 0], [0, size]]])
    levels = []
    while True:
        a, b, c = level[:, 0], level[:, 1], level[:, 2]
        if np.abs(a[0] - c[0]).sum() <= 1:
            return levels
        middle = (a + b) // 2
        levels.append((a, b, middle))
        level = np.concatenate([np.stack([c, a, middle], 1), np.stack([b, c, middle], 1)])


def simplify(grid, tolerance=GROUND_ERROR):
    """Maillage triangulaire adapté au relief (RTIN) d'une grille de côté 2^n + 1."""
    size = len(grid) - 1
    errors = np.zeros(grid.shape)
    # Bords gardés entiers : deux tuiles voisines se raccordent sans fente.
    errors[[0, -1], :] = errors[:, [0, -1]] = np.inf
    levels = halvings(size)
    for depth in range(len(levels) - 1, -1, -1):
        a, b, middle = levels[depth]
        error = np.abs((grid[a[:, 0], a[:, 1]] + grid[b[:, 0], b[:, 1]]) / 2 - grid[middle[:, 0], middle[:, 1]])
        if depth + 1 < len(levels):  # un triangle est coupé dès que l'une de ses moitiés doit l'être
            half = levels[depth + 1][2]
            below = errors[half[:, 0], half[:, 1]].reshape(2, -1).max(0)
            error = np.maximum(error, below)
        np.maximum.at(errors, (middle[:, 0], middle[:, 1]), error)

    faces, vertices = [], {}
    cut = (errors > tolerance).tolist()

    def keep(a, b, c):
        middle = (a[0] + b[0]) // 2, (a[1] + b[1]) // 2
        if abs(a[0] - c[0]) + abs(a[1] - c[1]) > 1 and cut[middle[0]][middle[1]]:
            keep(c, a, middle)
            keep(b, c, middle)
        else:
            faces.append([vertices.setdefault(p, len(vertices)) for p in (a, b, c)])

    keep((0, 0), (size, size), (size, 0))
    keep((size, size), (0, 0), (0, size))
    return np.array(list(vertices)), np.array(faces, np.uint32)


# ---------- Arbres ----------


def find_trees(canopy, built, step, infrared):
    """Un arbre par sommet du feuillage, hors bâtiments, avec sa hauteur et son envergure."""
    red_edge = np.asarray(infrared, np.float32)[::-1]
    green = (red_edge[..., 0] - red_edge[..., 1]) / (red_edge[..., 0] + red_edge[..., 1] + 1)
    green = ndimage.zoom(green, np.array(canopy.shape) / green.shape, order=1)
    foliage = np.where(built | (green < 0.08) | (canopy > 40), 0, canopy)
    smooth = ndimage.gaussian_filter(foliage, 1.1 / step)
    peaks = (smooth == ndimage.maximum_filter(smooth, footprint=disk(2.4 / step))) & (smooth > 2.2)
    rows, columns = np.nonzero(peaks)
    order = np.argsort(-smooth[rows, columns])
    rows, columns = rows[order], columns[order]
    # Envergure : rayon du disque de même surface que le feuillage rattaché à ce sommet.
    seeds = np.zeros(canopy.shape, np.int32)
    seeds[rows, columns] = np.arange(1, len(rows) + 1)
    distance, nearest = ndimage.distance_transform_edt(seeds == 0, return_indices=True)
    owner = seeds[tuple(nearest)]
    owner[(foliage < 1.5) | (distance * step > 8)] = 0
    area = np.bincount(owner.ravel(), minlength=len(rows) + 1)[1:] * step * step
    radius = np.clip(np.sqrt(area / math.pi), 0.9, 8)
    tall = ndimage.maximum_filter(foliage, size=3)[rows, columns]
    return columns * step, rows * step, tall, radius


def rail_heights(path, bare, surface):
    """Altitude d'une voie tous les 5 m : au sol, ou sur le tablier quand elle franchit un pont.

    Une voie n'a pas de marche. Entre le sol nu et la surface relevée, on retient la suite
    d'altitudes la plus régulière : la rame passe donc sur ses ponts et sous ceux des autres.
    """
    path = np.array(path)
    x, y = lambert(path[:, 0], path[:, 1])
    along = np.append(0, np.cumsum(np.hypot(np.diff(x), np.diff(y))))
    steps = np.arange(0, along[-1], RAIL_STEP)
    x, y = np.interp(steps, along, x) - WEST, np.interp(steps, along, y) - SOUTH
    inside = (x > 0) & (x < COLUMNS * TILE) & (y > 0) & (y < ROWS * TILE)
    runs = np.split(np.nonzero(inside)[0], np.nonzero(np.diff(np.nonzero(inside)[0]) > 1)[0] + 1)
    for run in runs:
        if len(run) < 4:
            continue
        spot = y[run].round().astype(int), x[run].round().astype(int)
        choices = np.column_stack([bare[spot], surface[spot]])
        price = np.column_stack([np.zeros(len(run)), 0.2 + 0.05 * np.abs(choices[:, 1] - choices[:, 0])])
        total, origin = price[0], []
        for i in range(1, len(run)):
            jump = np.abs(choices[i][None, :] - choices[i - 1][:, None])
            cost = total[:, None] + 10 * np.maximum(0, jump - 0.07 * RAIL_STEP)
            origin.append(cost.argmin(0))
            total = cost.min(0) + price[i]
        state = [int(total.argmin())]
        for back in reversed(origin):
            state.append(int(back[state[-1]]))
        level = choices[np.arange(len(run)), state[::-1]]
        level = ndimage.gaussian_filter1d(ndimage.median_filter(level, 7, mode="nearest"), 2)
        for _ in range(6):  # le relevé est confus dans les tranchées couvertes : on y lisse plus
            steep = np.abs(np.gradient(level)) > 0.075 * RAIL_STEP
            if not steep.any():
                break
            calm = ndimage.gaussian_filter1d(steep.astype(float), 6).clip(0, 0.25) * 4
            level = level + (ndimage.gaussian_filter1d(level, 6) - level) * calm
        yield x[run], y[run], level


def source(name: str, url: str) -> bytes:
    """Fichier du réseau, téléchargé dans `data/` la première fois."""
    path = ROOT / "data" / name
    if not path.exists():
        content = fetch(url)
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_name(f"{name}.partiel")
        partial.write_bytes(content)
        partial.replace(path)
    return path.read_bytes()


@functools.cache
def tram_paths():
    network = load_network(source("gtfs.zip", GTFS_URL), source("tram.json", TRAM_TRACKS_URL))
    return [
        line for line in network.to_json()["lines"]
        if line["mode"] == "tram" and line.get("vehicle") != "bustram"
    ]


def rails(bare, surface):
    """Profils de toutes les voies de tram, et sol relevé sous celles qui sont sur un pont."""
    profiles, raised = {}, bare.copy()
    v, u = np.mgrid[-4:5, -4:5]
    near = u * u + v * v <= 17
    for line in tram_paths():
        if line.get("vehicle") == "bustram":
            continue
        for path in line["paths"]:
            for x, y, level in rail_heights(path, bare, surface):
                profile = profiles.setdefault(line["id"], [])
                profile += np.round(np.column_stack([x, y, level]) * 10).astype(int).ravel().tolist()
                for a, b, h in zip(np.interp(np.arange(0, len(x), 0.4), np.arange(len(x)), x),
                                   np.interp(np.arange(0, len(x), 0.4), np.arange(len(x)), y),
                                   np.interp(np.arange(0, len(x), 0.4), np.arange(len(x)), level)):
                    rows = np.clip(round(b) + v[near], 0, bare.shape[0] - 1)
                    columns = np.clip(round(a) + u[near], 0, bare.shape[1] - 1)
                    if h - bare[round(b), round(a)] > 0.6:
                        raised[rows, columns] = np.maximum(raised[rows, columns], h)
    return profiles, raised


def lambert(lon, lat):
    """Longitude et latitude vers Lambert 93."""
    e, n, c = 0.0818191910428158, 0.725607765053267, 11_754_255.426096
    sine = np.sin(np.radians(lat))
    grown = np.arctanh(sine) - e * np.arctanh(e * sine)
    radius, angle = c * np.exp(-n * grown), n * np.radians(lon - 3)
    return 700_000 + radius * np.sin(angle), 12_655_612.049876 - radius * np.cos(angle)


@functools.cache
def lamp_posts():
    cache = CACHE / "eclairage.json"
    if not cache.exists():
        cache.write_bytes(fetch(LAMPS_URL))
    places = np.array([
        f["geometry"]["coordinates"][:2] for f in json.loads(cache.read_text())["features"]
        if f["geometry"] and f["properties"]["type"] == "Support"
    ])
    return lambert(places[:, 0], places[:, 1])


def street_lamps(ground):
    """Position des lampadaires et lumière qu'ils posent au sol, un pixel par mètre."""
    x, y = lamp_posts()
    x, y = x - WEST, y - SOUTH
    inside = (x > 0) & (x < COLUMNS * TILE - 1) & (y > 0) & (y < ROWS * TILE - 1)
    x, y = x[inside], y[inside]
    points = np.zeros((ROWS * TILE, COLUMNS * TILE), np.float32)
    np.add.at(points, (y.astype(int), x.astype(int)), 1)
    v, u = np.mgrid[-28:29, -28:29]
    halo = 1 / (1 + (u * u + v * v) / 45) ** 1.6
    light = signal.fftconvolve(points, halo.astype(np.float32), mode="same")
    light = 255 * (1 - np.exp(-0.9 * np.maximum(light - 0.03, 0)))
    Image.fromarray(light[::-1].astype(np.uint8)).save(OUT / "lumiere.webp", quality=80)
    foot = ground[(y / GROUND_STEP).astype(int), (x / GROUND_STEP).astype(int)]
    np.round(np.column_stack([x * 20, np.maximum(foot, 0) * 20, y * 20])).astype("<u2").tofile(OUT / "lampes.bin")
    return len(x)


KINDS = ("caduc", "persistant", "pin", "cyprès", "palmier")
SPECIES = {  # premiers mots du nom latin ; les autres essences publiques perdent leurs feuilles
    "persistant": (
        "Quercus ilex", "Quercus suber", "Ligustrum", "Olea", "Nerium", "Photinia", "Laurus", "Magnolia",
        "Arbutus", "Schinus", "Melaleuca", "Eucalyptus", "Eriobotrya", "Viburnum", "Pittosporum", "Ceratonia",
    ),
    "pin": ("Pinus", "Cedrus", "Abies", "Picea"),
    "cyprès": ("Cupressus", "Cupressocyparis", "Hesperocyparis", "Thuja", "Juniperus", "Taxus"),
    "palmier": ("Washingtonia", "Phoenix", "Trachycarpus", "Chamaerops", "Butia", "Brahea"),
}


@functools.cache
def tree_inventory():
    """Arbres de l'inventaire public : position en Lambert 93 et port."""
    cache = CACHE / "arbres.json"
    if not cache.exists():
        cache.write_bytes(fetch(TREES_URL))
    places, known = [], []
    for feature in json.loads(cache.read_text())["features"]:
        name = (feature["properties"]["nom_latin"] or "").strip()
        if feature["geometry"] and name:
            places.append(feature["geometry"]["coordinates"][:2])
            known.append(next((k for k, names in SPECIES.items() if name.startswith(names)), "caduc"))
    east, north = lambert(*np.array(places).T)
    codes = np.array([KINDS.index(k) for k in known])
    return np.column_stack([east, north]), codes


def listed_trees():
    places, codes = tree_inventory()
    return places - [WEST, SOUTH], codes


def add_missing(trees, canopy):
    """Ajoute les arbres publics que le LiDAR n'a pas isolés, surtout des palmiers trop fins."""
    x, y, tall, radius = trees
    places, codes = listed_trees()
    inside = (places > 3).all(1) & (places[:, 0] < COLUMNS * TILE - 3) & (places[:, 1] < ROWS * TILE - 3)
    places, codes = places[inside], codes[inside]
    crest = ndimage.maximum_filter(canopy, size=7)[(places[:, 1] * 2).astype(int), (places[:, 0] * 2).astype(int)]
    palm = codes == KINDS.index("palmier")
    distance, nearest = spatial.cKDTree(np.column_stack([x, y])).query(places)
    # Un palmier remplace l'arbre quelconque détecté à sa place.
    keep = np.ones(len(x), bool)
    keep[nearest[palm & (distance < 3)]] = False
    new = np.where(palm, crest > 1.5, (crest > 2.5) & (distance > 4.5))
    size = np.where(palm, 1.9, np.clip(crest * 0.28, 1, 4))
    parts = ((x, places[:, 0]), (y, places[:, 1]), (tall, np.clip(crest, 2, 25)), (radius, size))
    return tuple(np.concatenate([old[keep], more[new]]) for old, more in parts)


def tree_kinds(x, y, tall, radius):
    """Port de chaque arbre : d'après l'inventaire public, sinon supposé d'après sa forme."""
    places, codes = listed_trees()
    distance, nearest = spatial.cKDTree(places).query(np.column_stack([x, y]))
    # Jardins privés, sans inventaire : silhouette élancée = cyprès, sinon une moitié de persistants.
    guess = np.where(tall > 4.5 * radius, KINDS.index("cyprès"), (np.arange(len(x)) * 7919 % 100 < 50).astype(int))
    return np.where(distance < 4, codes[nearest], guess), (distance < 4).sum()


def surroundings(decks):
    """Eau (rouge) et voisinage des commerces (vert), un pixel par mètre."""
    size = (COLUMNS * TILE, ROWS * TILE)
    water = mask_of([ring for _, ring in topography("eau", "surface_hydrographique")], 1, size)
    water &= ~decks[:-1, :-1]
    shops = np.zeros(water.shape, np.float32)
    source = ROOT / "data" / "ridership" / "osm.json"
    if source.exists():  # téléchargé par tools.build_ridership
        for element in json.loads(source.read_text())["elements"]:
            tags, place = element.get("tags", {}), element.get("center", element)
            street = "shop" in tags or tags.get("amenity") in ("restaurant", "cafe", "bar", "fast_food", "bank", "pharmacy")
            if street and "lat" in place:
                x, y = lambert(place["lon"], place["lat"])
                column, row = int(x - WEST), int(y - SOUTH)
                if 0 <= column < size[0] and 0 <= row < size[1]:
                    shops[row, column] = 1
    near = ndimage.distance_transform_edt(shops == 0) if shops.any() else np.full(shops.shape, 99.0)
    image = np.zeros((*water.shape, 3), np.uint8)
    image[..., 0] = 255 * ndimage.gaussian_filter(water.astype(np.float32), 0.6)
    image[..., 1] = 255 * np.clip(1.6 - near / 9, 0, 1)
    Image.fromarray(image[::-1]).save(OUT / "usages.webp", lossless=True, method=6)


def disk(radius):
    reach = math.ceil(radius)
    y, x = np.mgrid[-reach:reach + 1, -reach:reach + 1]
    return x * x + y * y <= radius * radius


# ---------- Tuiles ----------


def align(data: bytes) -> bytes:
    return data + b"\0" * (-len(data) % 4)


def write_tile(column, row, blocks, ground, trees):
    """En-tête de 7 tailles, puis bâtiments, sol et arbres ; ordre lu par maquette/tiles.js."""
    if blocks:
        starts = np.cumsum([0] + [len(b[0]) for b in blocks[:-1]])
        shapes = np.concatenate([b[0] for b in blocks]).astype("<i2")
        sides = np.concatenate([b[1] for b in blocks])
        corners = np.concatenate([b[2] + s for b, s in zip(blocks, starts)]).astype("<u4")
        # Grandes faces d'abord : de loin, on ne dessine que le début de la liste.
        areas = np.concatenate([b[3] for b in blocks])
        rank = sum((areas < size).astype(int) for size in FACE_SIZES)
        corners = corners[np.argsort(rank, kind="stable")]
        kept = [3 * int((areas >= size).sum()) for size in FACE_SIZES]
    else:
        shapes, sides = np.zeros((0, 8), "<i2"), np.zeros((0, 4), np.uint8)
        corners, kept = np.zeros((0, 3), "<u4"), [0, 0]
    part = ground[row * TILE // GROUND_STEP:, column * TILE // GROUND_STEP:]
    side = TILE // GROUND_STEP + 1
    part = part[:side, :side]
    nodes, faces = simplify(part, GROUND_ERROR if blocks else 2 * GROUND_ERROR)
    floor = np.column_stack([nodes[:, 1], nodes[:, 0], part[nodes[:, 0], nodes[:, 1]] * 100])
    header = np.array([len(shapes), corners.size, len(floor), faces.size, len(trees), *kept], "<u4")
    content = b"".join(align(a.tobytes()) for a in (
        header, shapes, sides, corners,
        np.round(floor).astype("<u2"), faces.astype("<u2"), np.round(trees).astype("<u2"),
    ))
    content = gzip.compress(content, 7)
    (OUT / f"{column}-{row}.bin.gz").write_bytes(content)
    return len(shapes), corners.size // 3, faces.size // 3, len(content)


def tile_image(spot):
    west, south = WEST + spot[0] * TILE, SOUTH + spot[1] * TILE
    return photo(f"{spot[0]}-{spot[1]}", PHOTO, (west, south, west + TILE, south + TILE), (1280, 1280))


def build_block(east, north):
    """Construit un quartier. `maquette.json`, écrit en dernier, atteste qu'il est complet."""
    select(east, north)
    OUT.mkdir(parents=True, exist_ok=True)
    box = (WEST, SOUTH, EAST, NORTH)

    with ThreadPoolExecutor(8) as pool:  # tout télécharger d'abord, en parallèle
        for job in [
            pool.submit(heights, "sol", LIDAR.format("MNT"), box, 1),
            pool.submit(heights, "surface", LIDAR.format("MNS"), box, 1),
            pool.submit(heights, "hauteur", LIDAR.format("MNH"), box, 0.5),
            pool.submit(photo, "infrarouge", INFRARED, box, (COLUMNS * 256, ROWS * 256)),
            *(pool.submit(tile_image, (c, r)) for r in range(ROWS) for c in range(COLUMNS)),
        ]:
            job.result()
    ground = fill(heights("sol", LIDAR.format("MNT"), box, 1))
    surface = fill(heights("surface", LIDAR.format("MNS"), box, 1))
    canopy = np.nan_to_num(heights("hauteur", LIDAR.format("MNH"), box, 0.5))
    bare = ground
    spans = [ring for nature, ring in topography("ponts", "construction_surfacique") if nature == "Pont"]
    # Pont absent de la BD TOPO : contour et altitude accompagnent le monument qu'il dessert.
    added = [monument["deck"] for monument in monuments() if "deck" in monument]
    spans += [bridge["outline"] for bridge in added]
    decks = mask_of(spans, 1, ground.shape[::-1])
    # Tablier des ponts : la surface sans les véhicules ni les mâts qui la dépassent.
    deck = ndimage.gaussian_filter(ndimage.percentile_filter(surface, 25, size=9), 1)
    for bridge in added:
        deck[mask_of([bridge["outline"]], 1, ground.shape[::-1])] = bridge["level"]
    beds = ndimage.percentile_filter(surface, 40, size=5)
    profiles, raised = rails(ground, beds)
    (OUT / "voies.json").write_text(json.dumps(profiles, separators=(",", ":")))
    decks |= raised > ground
    ground = np.where(decks & (deck > raised), deck, raised)
    ground = np.where(decks, ground, ndimage.gaussian_filter(ground, 1))
    # Bord partagé avec le quartier voisin : le relevé brut, identique des deux côtés, évite les fentes.
    for edge in (np.s_[0], np.s_[-1], np.s_[:, 0], np.s_[:, -1]):
        ground[edge] = bare[edge]
    ground = np.maximum(ground, 0)[::GROUND_STEP, ::GROUND_STEP]  # les étangs sont au niveau de la mer

    city = buildings()
    recent = newer(city)
    print(f"{OUT.name} : {len(recent)} bâtiments récents ajoutés d'après la BD TOPO", flush=True)
    city += recent
    check_coverage(city, canopy)
    footprints = [r[0] for b in city for kind, r in b if kind == "Ground"]
    built = mask_of(footprints, 0.5, canopy.shape[::-1])
    built = ndimage.binary_dilation(built, iterations=2)
    tiles = {}
    for seed, surfaces in enumerate(city):
        surfaces = left_standing(surfaces)
        if not surfaces:
            continue
        points = np.concatenate([r[0] for _, r in surfaces])
        x, y = (points.min(0) + points.max(0))[:2] / 2
        column, row = int((x - WEST) // TILE), int((y - SOUTH) // TILE)
        origin = (WEST + column * TILE, SOUTH + row * TILE)
        block = mesh_building(surfaces, origin, seed * 7919)
        if block:
            tiles.setdefault((column, row), []).append(block)

    inside = mask_of(footprints, 1, bare.shape[::-1])
    foliage = np.clip(canopy[::2, ::2], 0, 40)
    height = np.where(inside, surface, bare + 0.5 * foliage)
    sky = model_light.sky_layers(np.where(decks, deck, bare), height, inside)[:-1, :-1]
    Image.fromarray(np.round(255 * sky[::-1]).astype(np.uint8)).save(OUT / "ciel.webp", quality=86, method=5)
    surroundings(decks)

    spots = [(c, r) for r in range(ROWS) for c in range(COLUMNS)]

    # Le soleil change d'un passage d'avion à l'autre : on le retrouve sur la tuile la plus bâtie.
    column, row = max(tiles, key=lambda spot: len(tiles[spot]))
    part = np.s_[row * TILE:(row + 1) * TILE, column * TILE:(column + 1) * TILE]
    sample = np.asarray(tile_image((column, row)), np.float32)[::-1][::5, ::5].mean(-1)
    trust, *sun = model_light.photo_sun(surface[part], sample)
    # Retrouvé, il ne varie plus que d'un cheveu ; sinon, chaque tuile cherche plus large.
    guesses = [(sun[0] + a, sun[1]) for a in (-7, 0, 7)] if trust > 0.2 else [
        (a, e) for a in range(102, 135, 8) for e in range(44, 63, 6)
    ]

    def tile_photo(spot):
        image = tile_image(spot)
        corner = spot[0] * TILE, spot[1] * TILE
        clean = model_light.tile_photo(np.asarray(image)[::-1], surface, inside, foliage, corner, TILE, guesses)
        # Garrigue, champs et étangs : deux fois moins fin suffit.
        side = 1024 if spot in tiles else 512
        image = Image.fromarray(clean[::-1]).resize((side, side), Image.LANCZOS)
        image.save(OUT / f"{spot[0]}-{spot[1]}.webp", quality=76, method=5)
        return image.resize((256, 256), Image.BOX)

    with ThreadPoolExecutor(4) as pool:
        small = list(pool.map(tile_photo, spots))
    overview = Image.new("RGB", (COLUMNS * 256, ROWS * 256))
    for (column, row), image in zip(spots, small):
        overview.paste(image, (column * 256, (ROWS - 1 - row) * 256))
    overview.save(OUT / "ensemble.webp", quality=74, method=5)
    infrared = photo("infrarouge", INFRARED, box, (COLUMNS * 256, ROWS * 256))

    x, y, tall, radius = add_missing(find_trees(canopy, built, 0.5, infrared), canopy)
    colors = np.asarray(overview.resize((COLUMNS * 128, ROWS * 128), Image.BOX), int)[::-1]
    tint = colors[np.minimum(y // 2, ROWS * 128 - 1).astype(int),
                  np.minimum(x // 2, COLUMNS * 128 - 1).astype(int)]
    kinds, _ = tree_kinds(x, y, tall, radius)
    packed = (tint[:, 0] >> 3 << 11) | (tint[:, 1] >> 2 << 5) | (tint[:, 2] >> 3)
    foot = ground[(y / GROUND_STEP).astype(int), (x / GROUND_STEP).astype(int)]
    trees = np.column_stack([x % TILE * 100, foot * 100, y % TILE * 100, tall * 100, radius * 100, packed, kinds])

    lamps = street_lamps(ground)

    totals = np.zeros(4, int)
    for column, row in spots:
        here = (x // TILE == column) & (y // TILE == row)
        totals += write_tile(column, row, tiles.get((column, row), []), ground, trees[here])

    soil = np.round(ground * 100).astype("<u2").tobytes()
    (OUT / "sol.bin.gz").write_bytes(gzip.compress(soil, 9))
    (OUT / "maquette.json").write_text(json.dumps({
        "west": WEST, "south": SOUTH, "tile": TILE, "columns": COLUMNS, "rows": ROWS, "groundStep": GROUND_STEP, "unit": UNIT,
        "buildings": len(city), "trees": len(x), "lamps": lamps,
    }))
    print(f"{OUT.name} : {len(city)} bâtiments, {len(x)} arbres, {lamps} lampadaires, "
          f"{totals[1]} triangles de bâti, {totals[2]} de sol, soleil {sun} ({trust:.2f})", flush=True)


def build_quietly(block):
    """Un quartier en échec n'arrête pas les autres : relancer l'outil le reprendra."""
    try:
        build_block(*block)
        if block != (0, 0):  # le centre-ville resservira à tools.build_facades
            shutil.rmtree(WORK)
    except Exception as error:
        print(f"{block} : échec, {error!r}", flush=True)
        return False
    return True


def build_horizon(kept):
    """Relief et photo de toute la métropole et de ses alentours, et liste des quartiers."""
    west = CENTRE[0] + min(b[0] for b in kept) * COLUMNS * TILE - FAR
    east = CENTRE[0] + (max(b[0] for b in kept) + 1) * COLUMNS * TILE + FAR
    south = CENTRE[1] + min(b[1] for b in kept) * ROWS * TILE - FAR
    north = CENTRE[1] + (max(b[1] for b in kept) + 1) * ROWS * TILE + FAR
    select(0, 0)
    layer = "ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES"
    horizon = fill(heights("lointain-metropole", layer, (west, south, east, north), FAR_STEP))
    np.round(np.maximum(horizon, 0) * 10).astype("<u2").tofile(TILES / "lointain.bin")
    half = (west + east) / 2, (south + north) / 2
    view = Image.new("RGB", (4096, 4096))
    for i, (left, right) in enumerate(((west, half[0]), (half[0], east))):
        for j, (top, low) in enumerate(((north, half[1]), (half[1], south))):
            part = photo(f"lointain-{i}{j}", PHOTO, (left, low, right, top), (2048, 2048))
            view.paste(part, (i * 2048, j * 2048))
    view.save(TILES / "lointain.webp", quality=74, method=5)
    write_index(kept, {
        "west": west - CENTRE[0], "south": south - CENTRE[1], "step": FAR_STEP, "size": horizon.shape[::-1],
    })


def towns():
    """Mairie de chaque commune de la métropole, pour s'y rendre depuis la page."""
    cache = CACHE / "communes.json"
    if not cache.exists():
        cache.write_bytes(fetch(TOWNS_URL))
    return [[t["nom"], *t["mairie"]["coordinates"]] for t in json.loads(cache.read_text())]


def write_index(kept, horizon):
    ready = [b for b in kept if (TILES / f"{b[0]}_{b[1]}" / "maquette.json").exists()]
    (TILES / "metropole.json").write_text(json.dumps({
        "west": CENTRE[0], "south": CENTRE[1], "tile": TILE, "columns": COLUMNS, "rows": ROWS,
        "horizon": horizon, "blocks": ready, "towns": towns(),
    }))
    return ready


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("quartiers", nargs="*", help="à (re)construire, comme 0_0 ou -1_2 ; sinon tous ceux qui manquent")
    parser.add_argument("--centre", action="store_true", help="seulement le centre-ville")
    options = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    kept = blocks()
    asked = [tuple(map(int, name.split("_"))) for name in options.quartiers] or ([(0, 0)] if options.centre else kept)
    todo = asked if options.quartiers else [
        b for b in asked if not (TILES / f"{b[0]}_{b[1]}" / "maquette.json").exists()
    ]
    build_horizon(kept)
    horizon = json.loads((TILES / "metropole.json").read_text())["horizon"]
    print(f"{len(todo)} quartiers à construire sur {len(kept)}", flush=True)
    with ProcessPoolExecutor(WORKERS) as pool:
        failed = []
        for block, done in zip(todo, pool.map(build_quietly, todo)):
            write_index(kept, horizon)  # la page montre les quartiers dès qu'ils sont prêts
            if not done:
                failed.append(f"{block[0]}_{block[1]}")
    print(f"{len(write_index(kept, horizon))} quartiers prêts sur {len(kept)}")
    if failed:
        raise SystemExit(f"À relancer, en échec : {' '.join(failed)}")


if __name__ == "__main__":
    main()
