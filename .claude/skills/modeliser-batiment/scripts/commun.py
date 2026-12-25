"""Chemins, projection et lecture des relevés, partagés par les outils du skill."""
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT))  # les outils se lancent avec python -I
from tools import build_model as modele  # noqa: E402

RELEVES = ROOT / "data" / "maquette" / "releves"  # hors du dépôt
PAGE = ROOT / "web" / "maquette"


def lonlat(east, north):
    """Inverse de la projection Lambert 93, par approches successives."""
    lon, lat = 3.88, 43.61
    for _ in range(8):
        x, y = modele.lambert(lon, lat)
        lon, lat = lon + (east - x) / 80700, lat + (north - y) / 111100
    return round(float(lon), 6), round(float(lat), 6)


def quartier(east, north):
    return "{}_{}".format(*modele.block_of(east, north))


def vers_lambert(place, turn, u, v):
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    return place[0] + u * c - v * s, place[1] + u * s + v * c


def fiche(name):
    """Position, orientation, sol et contours numérotés d'un relevé."""
    path = RELEVES / name / "fiche.txt"
    if not path.exists():
        sys.exit(f"Pas de relevé pour {name} : lancer d'abord relever.py {name} EST NORD.")
    text = path.read_text()
    head = re.search(r"place \[(\d+), (\d+)\], turn (-?[\d.]+) ; sol (-?[\d.]+)", text)
    plans = {int(m[1]): json.loads(m[2]) for m in re.finditer(r"^#(\d+) .*plan (\[.*\])$", text, re.M)}
    return [int(head[1]), int(head[2])], float(head[3]), float(head[4]), plans
