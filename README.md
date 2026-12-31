# Transports Montpellier en direct

Position en temps réel des trams et bus de la métropole de Montpellier, sur une carte.
Une seule application pour le web et le mobile : c'est une PWA, installable depuis le navigateur.
La ligne A (Bustram) y est traitée au même rang que les cinq lignes de tramway : affichée dès l'ouverture, suivie en continu et dotée d'une estimation d'affluence.

- Véhicules en direct (relevés toutes les 30 s par le collecteur, trajectoires lissées dans le navigateur), lignes de tram côte à côte sur les troncs communs, affluence par lueur autour des rames, destination, retard, prochains arrêts et modèle du véhicule
- Prochains départs à chaque arrêt et affluence estimée des quais
- Recherche d'une ligne ou d'un arrêt, filtres tram / bus / ligne (bus masqués au départ)
- Infos trafic, géolocalisation, ambiances nuit et jour commutables

## Lancer

Prérequis : Docker Compose (et [uv](https://docs.astral.sh/uv/) pour développer ou lancer les tests sur l'hôte).

```bash
sh deploy/secrets.sh   # crée .env, ou y ajoute les mots de passe manquants
docker compose up --build
```

Puis ouvrir http://localhost:8000. Les ports publiés sur `127.0.0.1` sont réglables dans `.env`
(`API_PORT`, `POSTGRES_PORT`, `REDIS_PORT`, par défaut 8000, 5432, 6379) — utile sous WSL si Windows
réserve le port 8000.

Pour mettre le site en ligne sur un serveur (HTTPS, limite de débit, sauvegardes) : [deploy/README.md](deploy/README.md).

### Mode développement

Lancer les services d'infrastructure et le collecteur dans Docker, puis l'API avec rechargement à chaud
sur l'hôte. `DATABASE_URL` et `REDIS_URL` sont à ajouter dans `.env` avec leurs mots de passe, sur le modèle
de `.env.example` :

```bash
docker compose up -d postgres redis migrate collector
set -a && source .env && set +a
uv run uvicorn backend.main:app --reload
```

```bash
uv run --group ridership --group maquette pytest
```

## Installer sur un téléphone

L'installation et la géolocalisation exigent que l'application soit servie en **HTTPS**
(`localhost` fait exception). Une fois en ligne : « Ajouter à l'écran d'accueil » dans Safari ou Chrome.

## Fonctionnement

Un seul collecteur (`python -m backend.collector`, protégé par un verrou PostgreSQL) interroge les
sources externes, calcule l'affluence, publie l'état temps réel dans **Redis** et archive le réseau,
les documents dérivés et l'historique dans **PostgreSQL**. L'API HTTP (`backend/main.py`) ne fait aucun
appel externe : elle sert les pages web et lit uniquement Redis et PostgreSQL. L'état des tâches est
visible sur `/api/status` et la santé du processus sur `/api/health`.

Chaque tram et bustram est placé sur la voie de son sens (`backend/motion.py`). La Métropole publie un
tracé par sens, mais leurs noms ne sont pas fiables : on retient celui qui fait rouler à droite. Les lignes
décrites par le fichier Bustram (`bustram.json`) sont exposées comme `mode: "tram"` et `vehicle: "bustram"`
(avec la précision de tracé des trams, mais sans attente sur voie unique). Pour les trams, là où les deux
tracés se confondent (voie unique vers Jacou, Saint-Jean-de-Védas, Juvignac, Lattes et Pérols), deux rames
opposées passent à tour de rôle : la seconde attend à l'entrée, comme l'impose la signalisation.
Aux aiguillages, repérés sur les tracés (`backend/junctions.py`), le premier tram arrivé passe et l'autre
attend au quai précédent ou un peu avant ; à Moularès, la 4 qui remonte passe avant les 1 et 3.
À chaque nouveau relevé, le collecteur mesure en mémoire l'écart entre la position prévue et celle reçue
(`backend/accuracy.py`), et la fiche du véhicule propose la courbe des trente dernières minutes.

### Fréquences du collecteur

Au démarrage, toute source encore fraîche dans `documents` est rechargée sans appel externe
(météo 1 h, spectacles 6 h, horaires SNCF / matchs / marchés 24 h, lieux 30 jours) et les boucles
reprennent selon l'âge réel. En cas d'échec, l'ancienne copie continue de servir, la tâche passe
en échec et réessaie après 5, 15 puis 60 min (sans dépasser sa période normale).

| Tâche | Source | Fréquence |
| --- | --- | --- |
| `tam-live` | `VehiclePosition.pb` et `TripUpdate.pb` (TaM) | 30 s, calé sur les publications de la TaM ; une seule relance 10 s après si elle est en retard. 300 s la nuit (0 véhicule) |
| `tam-alertes` | `Alert.pb` (TaM) | 300 s (5 min) |
| `parametres` | PostgreSQL (`vehicle_models`, `vehicles`, `rail_stations`, `clubs`, `settings`) | 300 s (5 min, relu dès le démarrage) |
| `sncf-retards` | GTFS-RT SNCF | 300 s (5 min, relu dès le démarrage) |
| `meteo` | Open-Meteo | 3600 s (1 h) |
| `spectacles` | OpenAgenda | 6 h |
| `purge` | Partitions `positions` (> 30 j), `job_runs` (> 30 j) et `trains` (> 90 j) | Quotidienne, 03 h 30 (Paris) |
| `tam-gtfs` | `GTFS.zip` (TaM, avec `If-Modified-Since`) | Quotidienne, 04 h 00 (Paris) |
| `sncf-gtfs` | GTFS SNCF | Quotidienne, 04 h 15 (Paris) |
| `jour-service` | Recalcul trains et marchés depuis `documents` (sans téléchargement) | Quotidienne, 05 h 00 (Paris) |
| `matchs` | TheSportsDB | Quotidienne, 05 h 00 (Paris) |
| `ponctualite` | Retards habituels des trams et du Bustram depuis `passages` (par type de jour) | Quotidienne, 05 h 10 (Paris), et au démarrage si la table est vide ou en retard |
| `allures` | Allure habituelle des trams, apprise des positions des 7 derniers jours et du jour en cours, et gardée en mémoire | Quotidienne, 05 h 20 (Paris), et à chaque démarrage |
| `marches` | DATAtourisme | Quotidienne, 06 h 00 (Paris) |
| `traces` | Tracés tram, bus et Bustram (Métropole) | Hebdomadaire (lundi 04 h 30) |
| `lieux` | Salles et stades (Wikidata + IGN) | Tous les 30 jours |

Le journal du collecteur (`docker compose logs -f collector`) montre le démarrage, chaque tâche
ponctuelle réussie, les pannes et les retours à la normale, et un résumé de `tam-live` toutes les 5 min.
Sans aucune ligne depuis plus de 10 min, quelque chose est bloqué.

### Où vit chaque donnée

Le collecteur et l'API n'utilisent plus le dossier `data/` (seuls les scripts de `tools/` s'en
servent encore).

| Donnée | Stockage | Rétention |
| --- | --- | --- |
| Direct (`live:vehicles`, `live:departures`, `live:trips`, `live:alerts`) | Redis | 5 min (11 min la nuit, 1 h alertes) |
| État simulation (`state:crowding`), `tam:pause`, `status:jobs`, `collector:heartbeat` | Redis | 2 h / durée pause / persistant en RAM / 2 min |
| Sources brutes/filtrées (`gtfs.zip`, `tram.json`, `bus.json`, `bustram.json`, `network`, `relief`, `timetable`, `tram_schedule`, `sncf.zip`, `lieux`, `matchs`, `marches`, `spectacles`, `meteo`) | PostgreSQL (`documents`) | Dernière version (`fetched_at`) |
| Réseau (`lines`, `stops`) et lieux (`venues`) | PostgreSQL | Sans suppression (upsert) |
| Courses (`trips`), passages (`passages`), alertes (`alerts`), météo (`weather`), événements (`events`) | PostgreSQL | Jamais purgés (futurs disparus d'une source supprimés dans `events`) |
| Ponctualité habituelle (`typical_delays`) et jours exclus (`excluded_days`) | PostgreSQL | Remplacée par type de jour / sans purge (`excluded_days` saisi à la main) |
| Précision des positions (`position_errors`) | PostgreSQL | Sans purge (cumul journalier par ligne et mode, lu par Grafana) |
| Trains SNCF avec retards (`trains`) | PostgreSQL | 90 jours |
| Positions (`positions`, partitionnée par jour) | PostgreSQL | 30 jours |
| Journal des tâches (`job_runs`) | PostgreSQL | 30 jours |
| Paramètres (`vehicle_models`, `vehicles`, `rail_stations`, `clubs`, `settings`) | PostgreSQL | Sans purge (`settings` horodaté par `valid_from`) |

### Modifier un paramètre

Le parc de véhicules, les gares SNCF, les clubs suivis et toutes les hypothèses chiffrées sont
stockés dans PostgreSQL et relus par le collecteur toutes les **5 minutes** (tâche `parametres`),
sans redémarrage ni redéploiement.

- **Ajouter un véhicule** (par exemple une nouvelle rame sur un modèle existant) :
  ```sql
  INSERT INTO vehicles (id, model_id, livery)
  SELECT '2131', id, 'foliage'
  FROM vehicle_models
  WHERE maker = 'CAF' AND name = 'Urbos 100X';
  ```
- **Changer un coefficient tout de suite** (chaque clé retient la ligne au plus grand `valid_from <= now()`) :
  ```sql
  INSERT INTO settings (key, valid_from, value, note)
  VALUES ('ridership.saturday', now(), '0.82'::jsonb, 'Ajustement après comptages du samedi');
  ```
- **Programmer un changement à une date future** (il s'appliquera seul à l'heure dite) :
  ```sql
  INSERT INTO settings (key, valid_from, value, note)
  VALUES ('crowding.crush', '2027-09-01 00:00:00+02', '1.3'::jsonb, 'Nouveau seuil à la rentrée');
  ```
- **Revenir en arrière** (supprimer la ligne récente pour restaurer l'entrée précédente, ou en insérer une nouvelle) :
  ```sql
  DELETE FROM settings
  WHERE key = 'ridership.saturday' AND valid_from > '2000-01-01 00:00:00+00';
  ```

**Délai de prise en compte** : 5 min au plus pour que le collecteur relise la base. Dès qu'une
valeur change, il recalcule localement (sans appel externe) la météo, les trains, les événements et
le document `relief` si besoin ; le direct et l'affluence l'appliquent au relevé suivant (~30 s),
l'API relit `relief` sous 60 s, et `clubs` prend effet au prochain relevé des matchs.

**Valeur invalide ou panne** : une clé absente, une table vide ou une valeur invalide (mauvais
type, `NaN`, part hors de `[0, 1]`, bornes non croissantes, diviseur nul ou négatif) retombe sur
la valeur par défaut du code pour **cette clé uniquement**, avec un avertissement journalisé une
seule fois tant que l'erreur ne change pas ; les autres clés continuent de s'appliquer et une clé
inconnue est ignorée avec avertissement. Si PostgreSQL est injoignable, le collecteur garde le
dernier instantané connu.

### Fichiers

| Fichier ou dossier | Rôle |
| --- | --- |
| `backend/collector.py` | Collecteur unique, planificateur, files de reprise et healthcheck (`check`) |
| `backend/jobs.py` | Tâches de contexte (SNCF, météo, événements) stockées dans `documents` |
| `backend/tam.py` | Client HTTP unique vers la TaM (304 conditionnel, pause partagée sur 429) |
| `backend/live.py` | Lecture et écriture Redis (temps réel, état de simulation, pause, statuts) |
| `backend/db.py` | Accès PostgreSQL (migrations, partitions, historique, documents, paramètres, verrou) |
| `backend/parameters.py` | Instantané immuable des paramètres en base, valeurs par défaut et validation |
| `backend/history.py` | Suivi des passages, courses prévues/observées et positions à archiver |
| `backend/punctuality.py` | Retards habituels des trams et du Bustram par type de jour, horaires prévus |
| `backend/gtfs.py` | Lignes, arrêts et tracés, depuis le GTFS |
| `backend/realtime.py` | Décodage des flux temps réel GTFS-RT |
| `backend/motion.py` | Trajectoire estimée des trams entre deux positions reçues |
| `backend/junctions.py` | Aiguillages : où deux voies se rejoignent ou se croisent, et qui y attend |
| `backend/habits.py` | Avance habituelle d'un tram, d'après les 15 situations passées les plus proches |
| `backend/accuracy.py` | Écart en mètres entre position prévue et relevé TaM suivant, gardé 30 min en mémoire |
| `backend/ridership.py` | Demande de voyageurs selon l'heure et le jour |
| `backend/context.py` | Effet des trains, des événements et de la météo |
| `backend/crowding.py` | Simulation des trams et des quais, y compris les rames pleines |
| `backend/season.json` | Effet de chaque jour du calendrier sur les trajets (généré) |
| `backend/events.py` | Spectacles, marchés, salons et matchs, tirés de sources publiques |
| `backend/fleet.py` | Modèle des véhicules selon leur numéro de parc (valeurs par défaut ; parc actif en base) |
| `backend/download.py` | Téléchargements bornés en taille et en durée |
| `backend/sources.py` | URLs des flux et fichiers open data |
| `backend/main.py` | API HTTP et fichiers web, sans appel externe ; compte en lecture seule |
| `deploy/`, `compose.prod.yaml` | Mise en ligne : Caddy, mots de passe, sauvegardes ([guide](deploy/README.md)) |
| `migrations/` | Schéma SQL PostgreSQL (tables et partitions) |
| `tools/build_ridership.py` | Fabrique la demande par ligne (`backend/ridership.json`) |
| `web/` | Application, sans étape de build |

Le backend est nécessaire : les flux TaM sont en Protobuf et n'autorisent pas la lecture directe
depuis un navigateur (pas de CORS). Le collecteur unique garantit que le nombre d'appels à la TaM ne
dépend pas du nombre d'utilisateurs.

Les cinq vues (`/`, `/relief/`, `/elastique/`, `/ponctualite/`, `/maquette/`) partagent la même barre de navigation, écrite dans
`web/views.css`. Chaque page fournit seulement deux teintes, `--bar-ground` et `--bar-ink`.

Le logo est dans `web/icons/` : `logo.svg` (d'où viennent les `icon-*.png`), `onglet.svg` (simplifié pour les petites
tailles), `symbole-jour.svg` et `symbole-nuit.svg` (menu), `symbole-noir.svg` (impression). Le T courbé par le vent est un
clin d'œil à la tramontane ; le point orange est une rame en direct.

La vue « En direct » (`web/app.js`) orchestre cinq modules ES sans build : `web/corridors.js` (faisceaux de
lignes de tram côte à côte), `web/theme.js` (ambiances nuit et jour, couleurs adaptées), `web/basemap.js`
(fond OpenFreeMap repeint en fondu), `web/layers.js` (couches MapLibre, pastilles et lueurs d'affluence)
et `web/panel.js` (résumé du réseau et fiches).

Le contenu des fiches (retards, affluence et son explication, départs d'un arrêt) est écrit une seule fois, dans
`web/sheets.js` et `web/sheets.css`, pour la carte et la maquette.

Les lignes sont tracées avec les relevés de la Métropole. Les rares liaisons qui n'y figurent pas sont
tracées en ligne droite d'arrêt en arrêt.

## La vue en relief

`/relief/` est une page séparée, avec sa propre interface. Le flux de voyageurs estimé y est élevé
en murs le long des lignes ; les trams en direct roulent sur la crête. On remonte ou descend la
journée avec le profil du bas, et l'éclairage suit le vrai lever et coucher du soleil. Le mode
« Chaleur » montre à plat l'activité des arrêts.

100 désigne le tronçon (ou l'arrêt, en mode chaleur) le plus chargé de la journée affichée : ce
n'est pas un taux de remplissage. Adresse directe : `/relief/?h=18&mode=chaleur`.

## La ville élastique

`/elastique/` redessine Montpellier selon le temps de trajet depuis un point que l'on déplace à la
main. Chaque lieu garde sa direction ; sa distance devient un nombre de minutes. Un anneau vaut dix
minutes.

- Les temps viennent des horaires **prévus** du jour (`/api/timetable`), trams et bus, marche
  (4,5 km/h, 20 % de détours) et correspondances comprises. Les retards en direct ne comptent pas.
- « Sans attente » : on part juste à temps, c'est le trajet le plus court de la demi-heure.
  « Attente moyenne » ajoute l'attente à l'arrêt de départ (moyenne de huit départs).
- Le calcul se fait dans le navigateur (`web/elastique/journeys.js`), la déformation dans `sheet.js`.
- Les arrêts sont dessinés à leur temps calculé (écart médian inférieur à 0,2 minute). Entre eux, la
  carte est interpolée : les rues sont une image de la ville, pas un temps à lire, et peuvent se
  chevaucher.
- Les voies de tram et le trajet affiché ne passent pas par cette interpolation (`tracks.js`) : chaque
  point du tracé a son propre temps, qui progresse d'un arrêt au suivant.
- Fond de ville : `uv run python -m tools.build_city` le refait (OpenFreeMap, données OpenStreetMap).

Adresse directe : `/elastique/?de=Mosson&h=23&trams&attente`.

## La ponctualité

`/ponctualite/` montre, pour un arrêt, une ligne de tram ou de Bustram, une direction et un type de jour,
à quelle heure la rame passe habituellement par rapport à l'horaire prévu (`/api/punctuality/{station_id}`).

- **Dix types de jour jamais mélangés** : semaine, samedi et dimanche en période scolaire, petites vacances
  ou vacances d'été (période contenant le 14 juillet), plus les jours fériés. Une date hors du calendrier
  scolaire embarqué est laissée de côté avec un avertissement.
- **Calcul quotidien (`ponctualite`, 5 h 10 Paris)** : pour chaque type, le collecteur retient jusqu'à 30
  jours de service terminés les plus récents ayant des passages tram, écarte les courses annulées, les
  arrêts ignorés, les arrivées au terminus et les écarts au-delà de ±30 min, puis rattache chaque passage
  au départ de référence le plus proche à 2 min près au plus (au plus un passage par jour et par départ).
  Le sens est donné par l'arrêt suivant : la TaM réécrit les noms de terminus au fil des périodes, et la
  ligne 4 porte le même dans les deux sens. La page y écrit « Sens A » ou « Sens B », d'après le code de sens du GTFS.
  Les départs de référence viennent du jour le plus récent, complété par les quatre précédents du même type :
  une panne d'un jour n'efface donc rien.
  Le résultat remplace le type dans `typical_delays` en une transaction. L'heure réelle retenue est la
  dernière estimation publiée par la TaM avant le passage.
- **Affichage** : sous 3 jours observés, seul l'horaire prévu est affiché (aucun nuage ni médiane) ; entre
  3 et 9 jours, les bornes réelles (min et max) ; à partir de 10 jours, le conseil « 9 jours sur 10 »
  (10e et 90e centiles), toujours arrondi vers le bas à la minute. Pour le type du jour courant, les
  départs affichés sont ceux de l'horaire publié (`tram_schedule`), chacun avec son historique s'il existe.
- **Exclure un jour anormal** (grève, panne générale…) : le 1er mai de chaque année est exclu d'office
  dans le code ; pour tout autre jour, ajouter une ligne dans `excluded_days` :
  ```sql
  INSERT INTO excluded_days (day, reason)
  VALUES ('2027-03-18', 'Grève nationale')
  ON CONFLICT (day) DO UPDATE SET reason = EXCLUDED.reason;
  ```

Adresse directe : `/ponctualite/?arret=Corum`.

## La maquette 3D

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

### Monuments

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

## Affluence : une estimation

La TaM ne publie pas l'occupation des rames. Trois niveaux sont calculés à partir de l'enquête
Origine-Destination 2015 et de la fréquentation publiée de chaque ligne, puis d'une simulation des
trams dans l'ordre de leurs passages réels. Les trains regroupent les voyageurs des gares autour de
leurs horaires réels ; concerts et matchs ajoutent leur public ; la météo joue à la marge.

Les trajets de l'enquête suivent la population autour de chaque arrêt, de 2016 à 2022. La gratuité
(fin 2023) est aussi postérieure à l'enquête : chaque motif est augmenté selon le sondage de
la [Cour des comptes](https://www.ccomptes.fr/sites/default/files/2025-11/20251128-S2025-1592-Contribution-financement-transports-collectifs-Montpellier.pdf),
puis le total est calé sur la fréquentation de 2026. La place à bord dépend de la longueur de la
rame, reconnue par son numéro et suivie de course en course (`block_id` des horaires).

Deux modèles statistiques complètent l'enquête :

- **Où** (`tools/build_ridership.py`) : pour chaque motif (travail, études, achats, loisirs), une
  régression relie les trajets de l'enquête aux lieux réels autour des arrêts (commerces, bureaux,
  universités, population…) et aux emplois du répertoire SIRENE. Elle sert seule aux lignes absentes
  de l'enquête : la ligne 5 (calée à 60 000 voyageurs/jour dans le total tram) et le Bustram A,
  ouvert en 2025, calé à 5 220 voyageurs/jour en plus (pointe publiée par la Ville de Montpellier,
  le quartier Eurêka étant en cours de livraison). À total journalier constant, deux hypothèses
  explicites complètent le modèle : un poids renforcé du motif travail vers les arrêts d'emploi
  d'Eurêka/Millénaire sur la ligne A (`LINE_A_WORK_WEIGHT`) et du motif université sur les nouveaux
  arrêts de campus au nord de la ligne 5 (`LINE_5_UNIVERSITY_WEIGHT`). Ailleurs, le modèle complète
  l'enquête, qui date : un trajet doit au plus la moitié de son estimation à l'enquête, moins s'il a
  peu de réponses (`SURVEY_TRUST`, `FEW_ANSWERS`). Ce dosage est un choix, pas une mesure.
  Le total de chaque arrêt, lui, est recalé sur l'enquête quand elle y a assez de réponses
  (`STOP_ANSWERS`), de même que ses horaires (`SCHEDULE_ANSWERS`), et la part de chaque ligne suit la population le long de son tracé depuis 2018.
  Entre arrêts voisins, habitants et commerces se partagent selon la desserte (`COMPETITION`) :
  l'hypercentre va d'abord à Comédie et à la gare Saint-Roch. À population égale, un quartier au
  revenu plus faible donne plus de voyageurs.
- **Quand** (`tools/build_season.py`) : six années de validations quotidiennes en Île-de-France,
  croisées avec les commerces et les bureaux autour de chaque station, donnent l'effet de chaque date sur les
  achats et sur les autres trajets. Aucune fête n'est listée : seuls comptent les écarts qui
  reviennent d'une année à l'autre. Le transfert de Paris à Montpellier est une hypothèse.

Survoler un tram ou un arrêt, ou déplier « Affluence estimée » dans sa fiche, montre ce qui compose
l'estimation : motifs de trajet à cette date, type de jour, trains, météo, événements, voyageurs
refusés par une rame pleine, ou descendus d'un tram à terminus partiel ou d'une autre branche (la
moitié des voyageurs qui vont ailleurs le prennent quand même, par hypothèse, et attendent la suite au
dernier arrêt commun). Chaque facteur est donné en points d'un indice (100 = rame pleine ou
quai très chargé), et leur somme fait l'indice, car la simulation suit chaque cause.

Les seuils, remplissages et coefficients sont des hypothèses par défaut (`backend/parameters.py`,
reprises en tête de `ridership.py`, `context.py`, `events.py` et `crowding.py`), modifiables en base
dans `settings`. Le résultat n'a pas pu être comparé à une occupation réelle.

Aucun événement n'est saisi à la main (`backend/events.py`) :

- **Spectacles** : OpenAgenda, relu toutes les 6 h.
- **Marchés, foires, salons** : DATAtourisme, relu une fois par jour (6 h). Aucune source ne publie leur
  fréquentation : elle est déduite du nombre de chalets ou d'exposants annoncé dans le texte. Un
  événement qui n'en donne pas est ignoré. Les jours de fermeture sont respectés ; les heures
  d'ouverture, rarement publiées, sont supposées.
- **Matchs** : TheSportsDB (football, rugby, handball, volley à domicile).
- **Lieux** : position et capacité de Wikidata ; sinon capacité estimée d'après la surface du bâtiment
  (IGN), juste à un facteur 2 près. La part venant en tram baisse avec la distance à l'arrêt.

```bash
uv run --group ridership python -m tools.build_ridership
uv run --group ridership python -m tools.build_season
```

## Données

- [Réseau urbain TaM](https://transport.data.gouv.fr/datasets/offre-de-transport-tam-en-temps-reel-gtfs-rt-urbain-et-suburbain) (GTFS et GTFS-RT), licence ODbL
- [Tracés des lignes de tram, de bus et de Bustram](https://data.montpellier3m.fr/), Montpellier Méditerranée Métropole
- Modèles des véhicules : Wikipédia ([tramway](https://fr.wikipedia.org/wiki/Tramway_de_Montpellier), [bus](https://fr.wikipedia.org/wiki/Autobus_de_Montpellier)), d'après [TC Infos](https://tc-infos.fr/reseau/230) ; la TaM ne les publie pas en open data
- Dessins des rames : originaux, dans `web/drawings.js` ; miniatures et maquette 3D partagent les mêmes mesures et livrées
- Affluence : [enquête OD 2015](https://data.montpellier3m.fr/dataset/enquete-origine-destination-en-transport-en-commun-odtc-de-2015-archive), [population fine](https://data.montpellier3m.fr/dataset/distribution-fine-de-la-population) et parkings tramway (Métropole), [validations quotidiennes](https://data.iledefrance-mobilites.fr/explore/dataset/histo-validations-reseau-ferre/) (Île-de-France Mobilités), emplois (répertoire SIRENE, Insee), revenus par quartier (Filosofi 2021, Insee), [fréquentation des gares](https://ressources.data.sncf.com/explore/dataset/frequentation-gares/) (SNCF), lieux © contributeurs OpenStreetMap (ODbL), calendrier scolaire (Éducation nationale)
- Contexte : trains [SNCF](https://transport.data.gouv.fr/) (ODbL), événements [OpenAgenda](https://openagenda.com) et [DATAtourisme](https://www.datatourisme.fr) (Licence Ouverte), matchs [TheSportsDB](https://www.thesportsdb.com), lieux [Wikidata](https://www.wikidata.org) (CC0), météo [Open-Meteo](https://open-meteo.com) (gratuit pour un usage non commercial)
- Maquette : [bâtiments 3D](https://data.montpellier3m.fr/dataset/batiments-3d-de-la-ville-et-metropole-de-montpellier) et [éclairage public](https://data.montpellier3m.fr/dataset/supports-declairage-public-de-montpellier-mediterranee-metropole) et [arbres](https://data.montpellier3m.fr/dataset/arbres-de-montpellier) (Métropole, ODbL), LiDAR HD, photographies aériennes et BD TOPO (IGN, Licence Ouverte), contours des communes ([API Découpage administratif](https://geo.api.gouv.fr)), photos de rue de la Métropole via [Panoramax](https://panoramax.ign.fr) (Licence Ouverte Etalab 2.0) ; affichage avec [three.js](https://threejs.org) (MIT, `web/vendor/three/LICENSE.txt`)
- Police des vues en relief, élastique et maquette : Archivo, licence OFL (`web/vendor/archivo/LICENSE.txt`)
- Fond de carte : [OpenFreeMap](https://openfreemap.org), © OpenStreetMap

## Licences

Le code est sous licence [MIT](LICENSE). Les données dérivées restent sous la licence de leurs sources :

- `web/maquette/stations.json` et `web/elastique/city.json` : ODbL, © contributeurs OpenStreetMap ;
- `backend/ridership.json` et `backend/season.json` : ODbL, sources citées dans « Données » ;
- `web/vendor/` : licences d'origine, jointes à chaque bibliothèque.

La licence MIT ne donne aucun droit sur les œuvres architecturales représentées dans la maquette, ni sur le nom
« Tramontpel » et son logo (`web/icons/`) : ils ne peuvent pas être repris pour un autre service sans accord.
