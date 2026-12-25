"""Prépare les façades en relief de l'Écusson à partir du relevé tools/facades_ecusson.txt.

    uv run python -m tools.build_reliefs

Le relevé est lu à l'œil sur des photos de rue redressées ; son format est décrit en tête du fichier.
La page construit ensuite les volumes (web/maquette/facades.js) : aucune photo n'est affichée.
"""

import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SURVEY = ROOT / "tools" / "facades_ecusson.txt"
OUT = ROOT / "web" / "maquette" / "facades-ecusson.json"
CORNER = 770_000, 6_279_000  # Lambert 93 ; origine des positions du relevé


def numbers(text):
    return [float(v) for v in text.split(",")]


def read(text) -> list:
    fronts = []
    for line in text.splitlines():
        kind, _, rest = line.partition(" ")
        if kind == "q":
            fronts[-1]["balustrade"] = True
        if not rest or kind.startswith("#"):
            continue
        if kind == "=":
            name, *ends, street, top, tint = rest.split()
            x0, y0, x1, y1 = map(float, ends)
            long = math.hypot(x1 - x0, y1 - y0)
            fronts.append({
                "name": name, "at": [CORNER[0] + x0, CORNER[1] + y0],
                "way": [round((x1 - x0) / long, 4), round((y1 - y0) / long, 4)], "long": round(long, 2),
                "street": float(street), "top": round(float(top) - float(street), 2), "tint": tint,
                "floors": [], "bands": [], "shops": [],
            })
        elif kind == "f":
            low, high, wide, places, *options = rest.split()
            options = "".join(options)
            balcony = re.search(r"B:([\d.]+)-([\d.]+)", options)
            floor = {"low": float(low), "high": float(high), "wide": float(wide), "at": numbers(places),
                     "with": re.sub(r"B:.*", "", options)}
            if balcony:
                floor["balcony"] = [float(balcony[1]), float(balcony[2])]
            fronts[-1]["floors"].append(floor)
        elif kind == "n":
            fronts[-1]["bands"] = [float(v) for v in rest.split()]
        elif kind == "c":
            places, low, high = rest.split()
            fronts[-1]["columns"] = {"at": numbers(places), "low": float(low), "high": float(high)}
        elif kind == "r":
            for shop in rest.split(";"):
                what, x0, x1, high, color = shop.split()
                fronts[-1]["shops"].append([what, float(x0), float(x1), float(high), color])
    return fronts


def main():
    fronts = read(SURVEY.read_text())
    OUT.write_text("[\n" + ",\n".join(json.dumps(f, separators=(",", ":")) for f in fronts) + "\n]\n")
    print(f"{len(fronts)} façades, {sum(len(f['at']) for front in fronts for f in front['floors'])} fenêtres, "
          f"{OUT.stat().st_size // 1024} Ko")


if __name__ == "__main__":
    main()
