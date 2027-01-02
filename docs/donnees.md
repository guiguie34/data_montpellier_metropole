# Données

## Où vit chaque donnée

Le collecteur et l'API n'utilisent plus le dossier `data/` (seuls les scripts de `tools/` s'en
servent encore).

| Donnée | Stockage | Rétention |
| --- | --- | --- |
| Direct (`live:vehicles`, `live:departures`, `live:trips`, `live:alerts`) | Redis | 5 min (11 min la nuit, 1 h alertes) |
| État simulation (`state:crowding`), `tam:pause`, `status:jobs`, `collector:heartbeat` | Redis | 2 h / durée pause / persistant en RAM / 2 min |
| Sources brutes/filtrées (`gtfs.zip`, `tram.json`, `bus.json`, `bustram.json`, `network`, `relief`, `timetable`, `tram_schedule`, `sncf.zip`, `lieux`, `matchs`, `marches`, `spectacles`, `meteo`) | PostgreSQL (`documents`) | Dernière version (`fetched_at`) |
| Réseau (`lines`, `stops`) et lieux (`venues`) | PostgreSQL | Sans suppression (upsert) |
| Courses (`trips`), passages (`passages`), alertes (`alerts`), météo (`weather`), événements (`events`) | PostgreSQL | Jamais purgés (futurs disparus d'une source supprimés dans `events`). L'heure prévue absente du flux est ajoutée à `passages` la nuit suivante, depuis le GTFS |
| Ponctualité habituelle (`typical_delays`) et jours exclus (`excluded_days`) | PostgreSQL | Remplacée par type de jour / sans purge (`excluded_days` saisi à la main) |
| Précision des positions (`position_errors`) | PostgreSQL | Sans purge (cumul journalier par ligne et mode, lu par Grafana) |
| Trains SNCF avec retards (`trains`) | PostgreSQL | 90 jours |
| Positions (`positions`, partitionnée par jour) | PostgreSQL | 30 jours |
| Journal des tâches (`job_runs`) | PostgreSQL | 30 jours |
| Dernier état des tâches, pauses et lancements demandés (`jobs`, et la vue `job_health` lue par Grafana) | PostgreSQL | Une ligne par tâche, remplacée à chaque passage |
| Paramètres (`vehicle_models`, `vehicles`, `rail_stations`, `clubs`, `settings`) | PostgreSQL | Sans purge (`settings` horodaté par `valid_from`) |

Le schéma des tables est dans [`migrations/`](https://github.com/guiguie34/data_montpellier_metropole/tree/main/migrations).
Une migration déjà publiée ne se modifie pas : on en ajoute une nouvelle.

## Les clés Redis

Redis ne contient que l'état du moment et n'écrit rien sur le disque : vidé, il se remplit de nouveau tout seul. Les
valeurs sont en JSON.

| Clé | Forme | Contenu |
| --- | --- | --- |
| `live:vehicles` | valeur unique | Véhicules en service, avec position, trajectoire et affluence |
| `live:departures` | un champ par arrêt | Prochains départs, affluence des quais, événements proches |
| `live:trips` | un champ par course | Prochains arrêts (`stops`) et écarts mesurés sur 30 min (`accuracy`) |
| `live:alerts` | valeur unique | Infos trafic |
| `state:crowding` | valeur unique | État de la simulation, repris après un redémarrage |
| `status:jobs` | un champ par tâche | Dernier succès et dernière erreur |
| `tam:pause` | valeur unique | Fin de la pause demandée par la TaM (erreur 429) |
| `collector:heartbeat` | valeur unique | Signe de vie du collecteur |

Le direct est réécrit à chaque relevé. Sa durée de vie de 5 minutes est une sécurité : si le collecteur s'arrête, les
positions disparaissent au lieu de rester figées. Elle n'a aucun lien avec les **30 minutes** de la courbe de
précision, qui sont l'âge maximum des écarts écrits *dans* `live:trips`.

## Sources

- [Réseau urbain TaM](https://transport.data.gouv.fr/datasets/offre-de-transport-tam-en-temps-reel-gtfs-rt-urbain-et-suburbain) (GTFS et GTFS-RT), licence ODbL
- [Tracés des lignes de tram, de bus et de Bustram](https://data.montpellier3m.fr/), Montpellier Méditerranée Métropole
- Modèles des véhicules : Wikipédia ([tramway](https://fr.wikipedia.org/wiki/Tramway_de_Montpellier), [bus](https://fr.wikipedia.org/wiki/Autobus_de_Montpellier)), d'après [TC Infos](https://tc-infos.fr/reseau/230) ; la TaM ne les publie pas en open data
- Dessins des rames : originaux, dans `web/drawings.js` ; miniatures et maquette 3D partagent les mêmes mesures et livrées
- Affluence : [enquête OD 2015](https://data.montpellier3m.fr/dataset/enquete-origine-destination-en-transport-en-commun-odtc-de-2015-archive), [population fine](https://data.montpellier3m.fr/dataset/distribution-fine-de-la-population) et parkings tramway (Métropole), [validations quotidiennes](https://data.iledefrance-mobilites.fr/explore/dataset/histo-validations-reseau-ferre/) (Île-de-France Mobilités), emplois (répertoire SIRENE, Insee), revenus par quartier (Filosofi 2021, Insee), [fréquentation des gares](https://ressources.data.sncf.com/explore/dataset/frequentation-gares/) (SNCF), lieux © contributeurs OpenStreetMap (ODbL), calendrier scolaire (Éducation nationale)
- Contexte : trains [SNCF](https://transport.data.gouv.fr/) (ODbL), événements [OpenAgenda](https://openagenda.com) et [DATAtourisme](https://www.datatourisme.fr) (Licence Ouverte), matchs [TheSportsDB](https://www.thesportsdb.com), lieux [Wikidata](https://www.wikidata.org) (CC0), météo [Open-Meteo](https://open-meteo.com) (gratuit pour un usage non commercial)
- Maquette : [bâtiments 3D](https://data.montpellier3m.fr/dataset/batiments-3d-de-la-ville-et-metropole-de-montpellier) et [éclairage public](https://data.montpellier3m.fr/dataset/supports-declairage-public-de-montpellier-mediterranee-metropole) et [arbres](https://data.montpellier3m.fr/dataset/arbres-de-montpellier) (Métropole, ODbL), LiDAR HD, photographies aériennes et BD TOPO (IGN, Licence Ouverte), contours des communes ([API Découpage administratif](https://geo.api.gouv.fr)), photos de rue de la Métropole via [Panoramax](https://panoramax.ign.fr) (Licence Ouverte Etalab 2.0) ; affichage avec [three.js](https://threejs.org) (MIT, `web/vendor/three/LICENSE.txt`)
- Police des vues en relief, élastique et maquette : Archivo, licence OFL (`web/vendor/archivo/LICENSE.txt`)
- Fond de carte : [OpenFreeMap](https://openfreemap.org), © OpenStreetMap

Le code est sous licence [MIT](https://github.com/guiguie34/data_montpellier_metropole/blob/main/LICENSE). Les données dérivées restent sous la licence de leurs sources :

- `web/maquette/stations.json` et `web/elastique/city.json` : ODbL, © contributeurs OpenStreetMap ;
- `backend/ridership.json` et `backend/season.json` : ODbL, sources citées dans « Données » ;
- `web/vendor/` : licences d'origine, jointes à chaque bibliothèque.
