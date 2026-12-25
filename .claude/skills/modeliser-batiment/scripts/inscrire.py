"""Déclare un lieu dans monuments.json et monuments.js, puis annonce ce que la reconstruction retirera.
inscrire.py ID "Nom affiché" --contours 0 2 [--rectangle u0 v0 u1 v1] [--distance 150] [--cap 200]
--contours : numéros de fiche.txt des bâtiments remplacés. --rectangle : zone supplémentaire à vider.
--rien : ne retire aucun bâtiment (statue, place). --cap : direction du regard, 0 = vers le nord.
Relancer avec le même ID remplace la fiche. --verifier ID : seulement le contrôle, sans rien écrire."""
import argparse
import json
import math
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import numpy as np
from commun import PAGE, fiche, lonlat, modele, quartier, vers_lambert

ask = argparse.ArgumentParser()
ask.add_argument("id")
ask.add_argument("nom", nargs="?")
ask.add_argument("--contours", nargs="+", type=int, default=[])
ask.add_argument("--rectangle", nargs=4, type=float, action="append", default=[])
ask.add_argument("--rien", action="store_true")
ask.add_argument("--distance", type=float, default=150)
ask.add_argument("--cap", type=float, default=200)
ask.add_argument("--verifier", action="store_true")
args = ask.parse_args()


def write(path, text):
    """D'un seul coup : une reconstruction en cours peut lire le fichier."""
    draft = path.with_suffix(".tmp")
    draft.write_text(text)
    os.replace(draft, path)


known = json.loads(modele.MONUMENTS.read_text())
if not args.verifier:
    module = PAGE / f"{args.id}.js"
    if not args.nom or not module.exists():
        sys.exit(f"Il faut un nom affiché et le module {module.name}.")
    place, turn, _, plans = fiche(args.id)
    rings = [plans[i] for i in args.contours] + [[[a, b], [c, b], [c, d], [a, d]] for a, b, c, d in args.rectangle]
    if not rings and not args.rien:
        sys.exit("Préciser --contours, --rectangle ou --rien.")
    if not rings:
        rings = [[[0, 0], [0.1, 0], [0.1, 0.1]]]
    # Plusieurs contours en un seul, reliés par l'origine : les allers-retours s'annulent.
    outline = rings[0] if len(rings) == 1 else [p for r in rings for p in [[0, 0], *r, r[0]]] + [[0, 0]]
    entry = {"id": args.id, "name": args.nom, "place": place, "turn": turn,
             "view": [*lonlat(*place), args.distance, args.cap, 60], "outline": outline}
    old = next((m for m in known if m["id"] == args.id), None)
    if old and "deck" in old:
        entry["deck"] = old["deck"]
    known = [entry if m is old else m for m in known] if old else [*known, entry]
    write(modele.MONUMENTS, "[\n" + ",\n".join("  " + json.dumps(m, ensure_ascii=False) for m in known) + "\n]\n")
    script = PAGE / "monuments.js"
    text, line = script.read_text(), f"  '{args.id}': () => import('./{args.id}.js'),\n"
    if f"'./{args.id}.js'" not in text:
        start = text.index("const MAKERS = {")
        end = text.index("\n};", start) + 1
        write(script, text[:end] + line + text[end:])

monument = next((m for m in known if m["id"] == args.id), None) or sys.exit("Lieu absent de monuments.json.")
modele.monuments = lambda: [monument]
place, turn = monument["place"], monument["turn"]
corners = [vers_lambert(place, turn, *p) for p in monument["outline"]]
reach = max(math.dist(p, place) for p in corners) + 60
c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
touched = {quartier(*place)}
for name in sorted(touched | {quartier(*p) for p in corners}):
    modele.select(*map(int, name.split("_")))
    if name not in {"{}_{}".format(*b) for b in modele.blocks()}:
        print(f"Quartier {name} : trop peu bâti, absent de la maquette détaillée.")
        continue
    city = modele.buildings()
    for source, group in (("Métropole 2020", city), ("BD TOPO", modele.newer(city))):
        for surfaces in group:
            points = np.concatenate([r[0][:, :2] for _, r in surfaces])
            middle = (points.min(0) + points.max(0)) / 2
            if math.dist(middle, place) > reach:
                continue
            left = modele.left_standing(surfaces)
            if len(left) == len(surfaces):
                continue
            touched.add(name)
            x, y = middle - place
            roofs = sum(kind == "Roof" for kind, _ in left)
            rest = f"RESTE {len(left)} surfaces dont {roofs} toits" if left else "retiré en entier"
            print(f"{source}, bâtiment vers u {x * c + y * s:.0f}, v {y * c - x * s:.0f} : {rest}")
print("À reconstruire : nice -n 5 uv run --group maquette python -m tools.build_model --", *sorted(touched))
