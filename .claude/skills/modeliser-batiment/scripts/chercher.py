"""Trouve un lieu : chercher.py "Zénith Sud" "2 place Pétrarque, Montpellier" …
Donne nom, est, nord (Lambert 93) et quartier. Vérifier ensuite sur plan.png : les noms trompent."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from commun import modele, quartier

for query in sys.argv[1:]:
    print(query)
    for index in ("poi", "address"):
        found = json.loads(modele.fetch("https://data.geopf.fr/geocodage/search", {"q": query, "index": index, "limit": 4, "lat": 43.61, "lon": 3.88}))
        for feature in found["features"]:
            facts = feature["properties"]
            x, y = modele.lambert(*feature["geometry"]["coordinates"])
            name = facts.get("label") or facts.get("toponym") or facts.get("name")
            town = facts.get("city")
            town = town[0] if isinstance(town, list) else town
            if 755_000 < x < 790_000 and 6_260_000 < y < 6_300_000:
                print(f"  {index:7} {str(name)[:70]} ({town}) : {x:.0f} {y:.0f}, quartier {quartier(x, y)}")
