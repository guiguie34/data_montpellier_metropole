# API HTTP

L'API sert les pages du site. Elle ne fait aucun appel externe : elle lit seulement Redis et PostgreSQL. Toutes les
routes sont en lecture seule et répondent en JSON.

!!! warning "API interne"
    Elle est faite pour le site et peut changer sans préavis. Pour réutiliser les données de la TaM, mieux vaut partir
    de la [source officielle](https://transport.data.gouv.fr/datasets/offre-de-transport-tam-en-temps-reel-gtfs-rt-urbain-et-suburbain).

## Direct

| Route | Contenu |
| --- | --- |
| `/api/vehicles` | Véhicules en service, événements et conditions du moment |
| `/api/stops/{stop_id}/departures` | Départs à venir d'un arrêt (20 au plus), affluence des quais, événements proches. Chaque départ donne son terminus réel (`terminus`), le sens d'une ligne en boucle (`way`), un itinéraire particulier (`via`) et son quai (`stop`) ; `planned` signale une heure calculée, faute de détail publié par la TaM ; `also` donne les passages suivants du même véhicule à d'autres endroits de l'arrêt |
| `/api/trips/{trip_id}` | Prochains arrêts d'une course (`stops`) et écarts de position sur 30 min (`accuracy`) |
| `/api/alerts` | Infos trafic en cours |

`stop_id` est l'`id` d'un arrêt de `/api/network` ; `trip_id`, le champ `trip` d'un véhicule.

Pour chaque véhicule, `lat`, `lon` et `time` sont le dernier relevé de la TaM. `motion` est la trajectoire calculée, ou
`null` s'il n'y en a pas :

| Champ | Sens |
| --- | --- |
| `path`, `backwards` | Tracé suivi dans `paths` de la ligne, et s'il est parcouru à l'envers |
| `start`, `step` | Heure du premier point, et secondes entre deux points |
| `distances` | Distance prévue en mètres depuis le début de la voie, pour chaque point |
| `skip` | Absent le plus souvent ; début et fin du détour que cette course ne fait pas, à sauter sur le tracé |
| `learned`, `held` | D'où vient la position : voir [Position des rames](positions.md) |

Dans `accuracy`, chaque point vaut `[heure, écart en mètres]`. Les heures sont des secondes depuis 1970 (UTC).

## Réseau et journée

| Route | Contenu |
| --- | --- |
| `/api/network` | Lignes (couleur, mode, tracés) et arrêts. `places`, rare : endroits d'un arrêt où ne passent pas les mêmes lignes, avec leurs quais (`quays`) |
| `/api/timetable` | Horaires prévus du jour, pour la vue élastique |
| `/api/relief` | Flux estimé par tronçon et activité des arrêts, pour la vue en relief |
| `/api/punctuality/{station_id}` | Retard habituel par ligne, direction et type de jour |

Ces réponses portent un `ETag` : en le renvoyant dans `If-None-Match`, on reçoit un simple `304` si rien n'a changé.

## Pages écrites par le serveur

| Route | Contenu |
| --- | --- |
| `/arret/{nom}/` | Un arrêt : départs du jour, ponctualité mesurée, prochains passages |
| `/ligne/{nom}/` | Une ligne : premiers et derniers départs, arrêts, correspondances, temps de trajet |
| `/sitemap.xml` | Les pages fixes de `web/sitemap.xml`, puis toutes celles ci-dessus |

`{nom}` est le nom sans accents ni ponctuation : `/arret/place-de-l-europe/`. Voir [Les cinq vues](vues.md).

## État du service

| Route | Contenu |
| --- | --- |
| `/api/health` | L'API répond |
| `/api/sante` | `200` si tout va bien ; `503` si les positions ont plus de 15 minutes ou la sauvegarde plus de 26 heures |
| `/api/status` | Dernier succès et dernière erreur de chaque tâche du collecteur |

Sur une machine de développement, `/api/sante` répond `503` : il n'y a pas de sauvegarde automatique.

## Erreurs

| Code | Sens |
| --- | --- |
| `404` | Arrêt inconnu, ou course sans prévision |
| `429` | En ligne seulement : plus de 600 appels par minute depuis une même adresse |
| `503` | Direct ou base indisponible : réessayer un peu plus tard |
