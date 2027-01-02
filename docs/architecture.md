# Architecture

Un seul collecteur (`python -m backend.collector`, protégé par un verrou PostgreSQL) interroge les
sources externes, calcule l'affluence, publie l'état temps réel dans **Redis** et archive le réseau,
les documents dérivés et l'historique dans **PostgreSQL**. L'API HTTP (`backend/main.py`) ne fait aucun
appel externe : elle sert les pages web et lit uniquement Redis et PostgreSQL. L'état des tâches est
visible sur `/api/status` et la santé du processus sur `/api/health`.

```mermaid
flowchart LR
  tam["TaM<br>positions, horaires, alertes"] --> collecteur
  autres["SNCF, météo, spectacles,<br>marchés, matchs, tracés"] --> collecteur
  collecteur["Collecteur<br>un seul à la fois"] -->|direct| redis[("Redis")]
  collecteur -->|réseau, historique,<br>documents| postgres[("PostgreSQL")]
  postgres -->|paramètres, positions<br>des derniers jours| collecteur
  redis --> api["API HTTP<br>lecture seule"]
  postgres --> api
  api --> navigateur["Navigateur<br>cinq vues"]
```

Le backend est nécessaire : les flux TaM sont en Protobuf et n'autorisent pas la lecture directe
depuis un navigateur (pas de CORS). Le collecteur unique garantit que le nombre d'appels à la TaM ne
dépend pas du nombre d'utilisateurs.

En ligne, Caddy se place devant l'API : voir le [guide de mise en ligne](https://github.com/guiguie34/data_montpellier_metropole/blob/main/deploy/README.md).

## Un relevé, du flux TaM à l'écran

1. Le collecteur télécharge les positions et les prévisions de la TaM, toutes les 30 secondes.
2. Il place chaque tram sur sa voie et calcule sa trajectoire pour les 90 secondes suivantes
   ([Position des rames](positions.md)).
3. Il fait avancer la simulation des voyageurs ([Affluence](affluence.md)).
4. Il publie le tout dans Redis, puis archive passages et positions dans PostgreSQL. Si PostgreSQL est en panne,
   les écritures attendent en mémoire et le direct continue.
5. Le navigateur lit `/api/vehicles` et fait glisser chaque rame le long de sa trajectoire (`web/motion.js`), sans saut.

## Fréquences du collecteur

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
| `purge` | Partitions `positions` (> 30 j), `job_runs` (> 30 j) et `trains` (> 90 j) | Quotidienne, 03 h 30 (Paris). En ligne, rien n'est effacé sans sauvegarde de moins de 26 h : nouvel essai toutes les heures |
| `tam-gtfs` | `GTFS.zip` (TaM, avec `If-Modified-Since`) | Quotidienne, 04 h 00 (Paris) |
| `sncf-gtfs` | GTFS SNCF | Quotidienne, 04 h 15 (Paris) |
| `jour-service` | Recalcul trains et marchés depuis `documents` (sans téléchargement) | Quotidienne, 05 h 00 (Paris) |
| `matchs` | TheSportsDB | Quotidienne, 05 h 00 (Paris) |
| `ponctualite` | Heures prévues manquantes dans `passages`, puis retards habituels des trams et des bus (par type de jour) | Quotidienne, 05 h 10 (Paris), et au démarrage si la table est vide ou en retard |
| `allures` | Allure habituelle des trams et des bus, apprise des positions des 7 derniers jours et du jour en cours, et gardée en mémoire | Quotidienne, 05 h 20 (Paris), et à chaque démarrage |
| `marches` | DATAtourisme | Quotidienne, 06 h 00 (Paris) |
| `traces` | Tracés tram, bus et Bustram (Métropole) | Hebdomadaire (lundi 04 h 30) |
| `lieux` | Salles et stades (Wikidata + IGN) | Tous les 30 jours |

Cette liste est aussi dans `backend/catalog.py`, avec les dépendances entre tâches : une nouvelle tâche s'ajoute aux deux
endroits. Le collecteur écrit le dernier état de chacune dans la table `jobs`, que le tableau Grafana « Tâches
planifiées » affiche sous forme de graphe. La sauvegarde, faite par son propre conteneur, y figure aussi.

`backend/jobctl.py` lance, suspend ou reprend une tâche sans redémarrer le collecteur : la commande écrit l'ordre dans la
table `jobs`, que le collecteur relit toutes les 5 secondes. Une tâche ne tourne jamais deux fois en même temps, et celles
à heure fixe passent l'une après l'autre. Les commandes sont dans
[la mise en ligne](https://github.com/guiguie34/data_montpellier_metropole/blob/main/deploy/README.md#agir-sur-une-t%C3%A2che).

Le journal du collecteur (`docker compose logs -f collector`) montre le démarrage, chaque tâche
ponctuelle réussie, les pannes et les retours à la normale, et un résumé de `tam-live` toutes les 5 min.
Sans aucune ligne depuis plus de 10 min, quelque chose est bloqué.

## Le site, côté navigateur

Les cinq vues (`/`, `/relief/`, `/elastique/`, `/ponctualite/`, `/maquette/`) partagent la même barre de navigation, écrite dans
`web/views.css`. `/correspondance/` est le second volet de la ponctualité. Chaque page fournit seulement deux teintes, `--bar-ground` et `--bar-ink`.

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

- **`web/nav.js`** garde l'arrêt choisi et les réglages d'une vue à l'autre, et suspend les mises à jour quand la page
  est masquée.
- **`web/motion.js`** déplace les rames à l'écran ; **`web/clock.js`** donne l'heure de service (la journée finit à 5 h).
- **`web/sw.js`** (service worker) garde les pages et les scripts sur l'appareil, pour passer vite d'une vue à l'autre.
  Le direct n'est jamais mis en cache. Le réseau est resservi 24 h au plus, puis seulement en cas de panne ; les
  horaires et le relief ne servent que pour leur jour de service.

Toute modification de `web/` crée un nouveau cache. La nouvelle version s'installe en arrière-plan et sert à partir de
la page suivante : **recharger deux fois** pour la voir.

## Fichiers

| Fichier ou dossier | Rôle |
| --- | --- |
| `backend/collector.py` | Collecteur unique, planificateur, files de reprise et healthcheck (`check`) |
| `backend/catalog.py` | Liste des tâches planifiées, leur fréquence et leurs dépendances, pour le tableau Grafana |
| `backend/jobctl.py` | Commandes `liste`, `lancer`, `pause` et `reprendre` des tâches planifiées |
| `backend/jobs.py` | Tâches de contexte (SNCF, météo, événements) stockées dans `documents` |
| `backend/tam.py` | Client HTTP unique vers la TaM (304 conditionnel, pause partagée sur 429) |
| `backend/live.py` | Lecture et écriture Redis (temps réel, état de simulation, pause, statuts) |
| `backend/db.py` | Accès PostgreSQL (migrations, partitions, historique, documents, paramètres, verrou) |
| `backend/parameters.py` | Instantané immuable des paramètres en base, valeurs par défaut et validation |
| `backend/history.py` | Suivi des passages, courses prévues/observées, heures prévues et positions à archiver |
| `backend/pages.py` | Pages des arrêts et des lignes, en HTML, et leur ajout au plan du site |
| `backend/punctuality.py` | Retards habituels des trams et des bus par type de jour, horaires prévus |
| `backend/detours.py` | Détours du tracé publié que seules certaines courses d'une ligne font (ligne 13) |
| `backend/gtfs.py` | Lignes, arrêts et tracés, depuis le GTFS |
| `backend/realtime.py` | Décodage des flux temps réel GTFS-RT |
| `backend/planned.py` | Départs prévus des lignes absentes du flux en direct |
| `backend/motion.py` | Trajectoire estimée des trams entre deux positions reçues |
| `backend/junctions.py` | Aiguillages : où deux voies se rejoignent ou se croisent, et qui y attend |
| `backend/habits.py` | Avance habituelle d'un tram ou d'un bus, d'après les 15 situations passées les plus proches |
| `backend/accuracy.py` | Écart en mètres entre position prévue et relevé TaM suivant, gardé 30 min en mémoire |
| `backend/relief.py` | Flux de voyageurs par tronçon et activité des arrêts, pour la vue en relief |
| `backend/timetable.py` | Horaires prévus du jour, resserrés pour le calcul de trajets de la vue élastique |
| `backend/ridership.py` | Demande de voyageurs selon l'heure et le jour |
| `backend/context.py` | Effet des trains, des événements et de la météo |
| `backend/crowding.py` | Simulation des trams et des quais, y compris les rames pleines |
| `backend/season.json` | Effet de chaque jour du calendrier sur les trajets (généré) |
| `backend/events.py` | Spectacles, marchés, salons et matchs, tirés de sources publiques |
| `backend/fleet.py` | Modèle des véhicules selon leur numéro de parc (valeurs par défaut ; parc actif en base) |
| `backend/download.py` | Téléchargements bornés en taille et en durée |
| `backend/sources.py` | URLs des flux et fichiers open data |
| `backend/main.py` | API HTTP et fichiers web, sans appel externe ; compte en lecture seule |
| `deploy/`, `compose.prod.yaml` | Mise en ligne : Caddy, mots de passe, sauvegardes ([guide](https://github.com/guiguie34/data_montpellier_metropole/blob/main/deploy/README.md)) |
| `migrations/` | Schéma SQL PostgreSQL (tables et partitions) |
| `tools/build_ridership.py` | Fabrique la demande par ligne (`backend/ridership.json`) |
| `web/` | Application, sans étape de build |
