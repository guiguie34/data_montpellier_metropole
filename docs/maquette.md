# La maquette 3D

`/maquette/` montre toute la métropole en volume, avec les trams en direct et le soleil à l'heure et au
jour choisis. Un champ de recherche mène à un arrêt de tram ou à une des 31 communes.

- **Quartiers** : la métropole est découpée en 77 rectangles de 3 × 2 km (157 000 bâtiments). La page
  charge ceux qui sont proches du regard et libère les autres (`web/maquette/tiles.js`) ; au loin, et là
  où il y a moins de 20 bâtiments, elle montre une photo aérienne sur un relief simplifié.

- **Réel** : volumes et formes de toits (2020), relief, arbres (position, hauteur, envergure), photo
  aérienne, eau, lampadaires, position du soleil, longueur des rames. Les vitrines sont près des
  commerces connus d'OpenStreetMap (si `data/ridership/osm.json` existe).
- **Inventé** : fenêtres, volets, balcons, devantures et teintes des façades, tuiles en relief, fenêtres
  allumées la nuit, clair de lune.
- **Place de la Comédie** : les façades visibles de la rue viennent de photos de 2021
  (`tools/build_facades.py`). Le soleil du matin et les obstacles sont atténués, pas toujours effacés ;
  les rez-de-chaussée trop encombrés gardent leur version dessinée.
- **Rames et Bustram** (`web/drawings.js`, `web/maquette/rames.js`, `web/bus.js`, `web/maquette/bus.js`) : les
  quatre modèles de tram et le MAN Lion's City 12 E de la ligne A sont mesurés sur des profils à l'échelle.
  Les livrées sont des dessins originaux inspirés des vraies ; les bus suivent la route sur leurs deux
  essieux, sans rails. Leur répartition par numéro de parc (valeurs initiales dans `backend/fleet.py` et
  `migrations/003_parameters.sql`, puis modifiables en base) vient d'une liste du parc du 24/12/2026.
- **Affluence** : cliquer sur une rame ou sur un arrêt (son nom ou ses quais) ouvre sa fiche, avec la même
  affluence estimée et la même explication dépliable que sur la carte.
- **Arbres** : l'espèce des arbres publics vient de l'inventaire de la Ville de Montpellier ; ailleurs, le port est
  supposé d'après la silhouette. Les arbres caducs perdent leurs feuilles en hiver, à des dates approchées.
- **Lumière** (`tools/model_light.py`) : la part de ciel visible est calculée partout pour assombrir rues
  et cours. Les ombres de la photo aérienne sont repérées en retrouvant le soleil du jour de la prise de
  vue, puis effacées ; il en reste des traces par endroits, surtout sous les arbres.
- **Monuments** : un peu plus de quatre-vingts lieux sont modélisés à la main et trouvables par la recherche (liste ci-dessous).
- **Stations** (`web/maquette/stations.js`) : quais et abris sont à leur place d'après OpenStreetMap
  (`uv run --group maquette python -m tools.build_stations`). 13 quais absents du relevé sont supposés
  le long de la voie ; le mobilier (bancs, totems, distributeurs) est inventé, sans logo.
- **Façades de l'Écusson** (`web/maquette/facades.js`) : autour de la rue de la Loge, de la préfecture, de la
  Poste et de la cour d'appel, 57 façades sont construites en relief. Étages, travées, balcons et devantures
  sont relevés à l'œil sur des photos de rue (`tools/facades_ecusson.txt`, puis
  `uv run python -m tools.build_reliefs`). Aucune photo n'est affichée et aucune enseigne n'est reprise ; les
  dessins de ferronnerie et l'angle des volets sont inventés.
- **Bâtiments récents** : ceux que la BD TOPO de l'IGN connaît et qui manquent aux données de 2020 sont
  ajoutés au calcul d'un quartier, avec leur contour et leur hauteur exacts mais un toit plat.
- **Fluidité** : vue immobile, la page se limite à trente images par seconde. De loin, les petites faces
  des bâtiments et des monuments ne sont pas dessinées. Si l'appareil peine quand on se déplace, ces
  simplifications commencent de plus près, puis l'image perd en netteté (`adapt` dans `maquette.js`).
- L'altitude des voies est déduite du LiDAR : une rame passe sur ses ponts et sous ceux des autres. Elle
  est approchée dans la tranchée du Corum, où le relevé est confus.

## Monuments

Chaque monument est un module de `web/maquette/` qui remplace le volume simple des données. Plans et hauteurs
viennent du LiDAR HD ; portes, fenêtres, colonnes et couleurs, de photos ; ce qu'aucune source ne montre
est supposé, et signalé en commentaire dans le module. Les sculptures sont simplifiées et aucun logo n'est repris.

| Secteur | Monuments |
|---|---|
| Écusson et Comédie | Cathédrale Saint-Pierre et faculté de médecine, Opéra Comédie, fontaine des Trois Grâces, Corum, Carré Sainte-Anne, église Saint-Roch, Polygone, préfecture, cour d'appel, musée Fabre, Notre-Dame des Tables, hôtel Richer de Belleval et place de la Canourgue, halles Castellane et Laissac, immeuble du Scaphandrier, tour de la Babotte, tour des Pins, Jardin des Plantes, Citadelle, kiosque Bosc et Pavillon populaire, hôtel Saint-Côme, hôtel des Trésoriers de France, hôtel de Varennes, Agora de la danse, faculté de droit, MO.CO. Panacée, églises Saint-Denis et Saint-Mathieu, temple de la rue Maguelone, site Saint-Charles, Le Triangle, stade Philippidès |
| Peyrou | Arc de triomphe, statue de Louis XIV, château d'eau, aqueduc Saint-Clément |
| Gares | Saint-Roch, Sud de France, le Belaroïa, Higher Roch, MO.CO. |
| Antigone et Port Marianne | Place du Nombre d'Or, esplanade de l'Europe et Hôtel de Région, Arbre Blanc, hôtel de ville, Le Nuage, RBC Design Center, place de Thessalie, Odysseum, piscine olympique, médiathèque Émile-Zola, bassin Jacques-Cœur, parc Marianne, La Folie Divine, Koh-I-Noor, lycée Georges-Frêche, Cambacérès (bureaux et Halle de l'innovation), campus Anima (projet, ouverture annoncée en 2027) |
| Ouest | Stade de la Mosson et son tifo, Pierresvives, stade Yves-du-Manoir, Halle Tropisme, Cité Créative (Jardins Secrets, campus ESMA, casernes et îlots récents), château de Lavérune, tours et église de Cournonterral, oppidum de Murviel, terminus de la Mosson |
| Nord | Faculté de médecine, château d'O, palais des sports René-Bougnol, serre amazonienne, domaine de Méric, hôpital Lapeyronie, Atrium de l'université Paul-Valéry, station Occitanie |
| Est et métropole | Châteaux de Flaugergues, de la Mogère et de Castries, aqueduc de Castries, Arena, parc des expositions, cathédrale de Maguelone, Zénith Sud, domaine de Grammont |

Pour en ajouter un : écrire le module (la boîte à outils `web/maquette/atelier.js` fournit volumes, toits, façades
percées, murs-rideaux et colonnes ; `web/maquette/trame.js`, les façades contemporaines), le déclarer dans `MAKERS` (`web/maquette/monuments.js`), puis dans
`web/maquette/monuments.json` :

- `place` (Lambert 93) et `turn` (degrés) : position et orientation ;
- `view` : longitude, latitude, distance, cap et inclinaison de la vue proposée par la recherche ;
- `outline` : contour, dans le repère du monument, des anciennes surfaces à retirer ;
- `deck` (facultatif) : contour et altitude d'un pont absent de la BD TOPO, comme celui du Peyrou.

Reconstruire ensuite son quartier : `uv run --group maquette python -m tools.build_model -- -2_1`. Un
quartier en échec est nommé à la fin, et l'outil rend alors un code d'erreur.

Les tuiles (1,5 Go, 7 à 37 Mo par quartier) ne sont pas dans le dépôt. Il faut les produire une fois :
environ 2 h avec 2 quartiers à la fois, 5 Go de mémoire et 1,5 Go de fichiers de travail dans
`data/maquette/`. Interrompu, l'outil reprend aux quartiers manquants. Il télécharge
lui-même le réseau (`data/gtfs.zip`, `data/tram.json`) s'il manque ; supprimer ces deux fichiers pour le
mettre à jour :

```bash
uv run --group maquette python -m tools.build_model           # toute la métropole
uv run --group maquette python -m tools.build_model --centre  # ou seulement le centre
uv run --group maquette python -m tools.build_facades  # facultatif : vraies façades de la Comédie
```

Adresse directe : `/maquette/?vue=Corum&h=17&jour=07-21` ; `vue` accepte aussi un arrêt ou une commune.
