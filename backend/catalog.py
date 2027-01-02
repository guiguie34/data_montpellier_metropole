"""Tâches planifiées, et celles dont chacune utilise le résultat : seule source du tableau Grafana « Tâches planifiées »."""

from dataclasses import dataclass

MINUTE, HOUR, DAY = 60, 3600, 86400


@dataclass(frozen=True)
class Job:
    name: str
    schedule: str
    max_age_s: int  # sans réussite plus récente, la tâche est en retard
    spot: tuple  # (colonne, rangée) dans le graphe
    after: tuple = ()


# L'affluence et le direct continuent avec les dernières données connues quand une source manque : un lien dit
# d'où vient un problème, il n'empêche pas une tâche de tourner.
JOBS = (
    Job("tam-gtfs", "chaque jour à 4 h 00", 26 * HOUR, (4, 0)),
    Job("traces", "le lundi à 4 h 30", 8 * DAY, (2, 0)),
    Job("sncf-gtfs", "chaque jour à 4 h 15", 26 * HOUR, (0, 0.8)),
    Job("marches", "chaque jour à 6 h 00", 26 * HOUR, (0, 1.8)),
    Job("lieux", "tous les 30 jours", 31 * DAY, (0, 2.8)),
    Job("parametres", "toutes les 5 min", 20 * MINUTE, (3, 0)),
    Job("meteo", "toutes les heures", 150 * MINUTE, (2.4, 2.8)),
    Job("matchs", "chaque jour à 5 h 00", 26 * HOUR, (3.6, 2.8)),
    Job("jour-service", "chaque jour à 5 h 00", 26 * HOUR, (1, 1.8), ("sncf-gtfs", "marches")),
    Job("sncf-retards", "toutes les 5 min", 20 * MINUTE, (1, 0.8), ("sncf-gtfs",)),
    Job("spectacles", "toutes les 6 h", 13 * HOUR, (1, 2.8), ("lieux",)),
    Job("tam-alertes", "toutes les 5 min", 20 * MINUTE, (5.2, 0), ("tam-gtfs",)),
    Job(
        "tam-live",
        "toutes les 30 s, 5 min la nuit",
        15 * MINUTE,
        (3, 1.5),
        ("tam-gtfs", "traces", "parametres", "jour-service", "sncf-retards", "meteo", "matchs", "spectacles"),
    ),
    # Le direct utilise aussi les allures, mais celles apprises la veille : pas de boucle dans le graphe.
    Job("allures", "chaque jour à 5 h 20", 26 * HOUR, (5.2, 2.3), ("tam-live",)),
    Job("ponctualite", "chaque jour à 5 h 10", 26 * HOUR, (5.2, 1.1), ("tam-live", "tam-gtfs")),
    Job("purge", "chaque jour à 3 h 30", 26 * HOUR, (6.4, 0.7)),
    Job("sauvegarde", "une fois par jour", 26 * HOUR, (6.4, 1.9)),  # hors du collecteur : deploy/sauvegarde.sh
)
