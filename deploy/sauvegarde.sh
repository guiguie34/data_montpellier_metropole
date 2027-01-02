#!/bin/sh
# Une sauvegarde par jour, relue avant d'être gardée. Les anciennes ne sont effacées qu'après une réussite.
set -eu
umask 077
dossier=/sauvegardes
garder=14
trap 'exit 0' TERM INT

# Résultat de la tâche, lu par le tableau Grafana « Tâches planifiées ». Arguments : début, réussite, erreur.
noter() {
  psql -qX -v ON_ERROR_STOP=1 -v debut="$1" -v ok="$2" -v erreur="$3" <<'FIN' || echo "État de la sauvegarde non noté" >&2
INSERT INTO job_runs (job, started_at, finished_at, ok, error)
VALUES ('sauvegarde', to_timestamp(:debut), now(), :'ok', nullif(:'erreur', ''));
UPDATE jobs SET finished_at = now(), duration_s = extract(epoch FROM now() - to_timestamp(:debut)), ok = :'ok',
  error = nullif(:'erreur', ''), running_since = NULL, last_success = CASE WHEN :'ok' THEN now() ELSE last_success END
WHERE name = 'sauvegarde';
FIN
}

# Lancement demandé par « python -m backend.jobctl lancer sauvegarde ».
demandee() {
  [ "$(psql -qXAt -c "UPDATE jobs SET requested_at = NULL, running_since = now()
    WHERE name = 'sauvegarde' AND requested_at IS NOT NULL RETURNING 'oui'")" = oui ]
}

# Une sauvegarde interrompue par un redémarrage n'est plus en cours.
psql -qX -c "UPDATE jobs SET running_since = NULL WHERE name = 'sauvegarde'" || true
demande=
while :; do
  if [ -n "$demande" ] || [ -z "$(find "$dossier" -name 'transports-*.dump' -mmin -1430)" ]; then
    essai="$dossier/.en-cours"
    debut=$(date +%s)
    if pg_dump --format=custom --no-owner --file="$essai" && pg_restore --list "$essai" >/dev/null; then
      fichier="$dossier/transports-$(date -u +%Y-%m-%d-%Hh%M).dump"
      mv "$essai" "$fichier"
      echo "Sauvegarde réussie : $fichier ($(du -h "$fichier" | cut -f1))"
      # Noms datés : l'ordre alphabétique est l'ordre chronologique.
      ls -1 "$dossier"/transports-*.dump | sort -r | tail -n +$((garder + 1)) | while read -r vieux; do rm -f "$vieux"; done
      noter "$debut" true ""
    else
      echo "Échec de la sauvegarde, nouvel essai dans 15 minutes" >&2
      rm -f "$essai"
      noter "$debut" false "pg_dump ou relecture en échec, voir le journal du conteneur"
    fi
  fi
  # Date de la copie la plus récente, lue par /api/sante. Relue à chaque tour : si les copies
  # disparaissent, la date vieillit et l'alerte part.
  derniere=$(find "$dossier" -name 'transports-*.dump' | sort | tail -n 1)
  if [ -n "$derniere" ]; then
    psql -qX -v ON_ERROR_STOP=1 -v quand="$(stat -c %Y "$derniere")" <<'FIN' || echo "Date de sauvegarde non notée" >&2
INSERT INTO documents (name, body, fetched_at) VALUES ('sauvegarde', '', to_timestamp(:quand))
ON CONFLICT (name) DO UPDATE SET fetched_at = EXCLUDED.fetched_at;
UPDATE jobs SET last_success = to_timestamp(:quand), finished_at = coalesce(finished_at, to_timestamp(:quand)),
  ok = coalesce(ok, true), next_run = to_timestamp(:quand) + interval '1430 minutes'
WHERE name = 'sauvegarde';
FIN
  fi
  # Toutes les 15 minutes, ou dès qu'une sauvegarde est demandée.
  demande=
  tour=0
  while [ $tour -lt 30 ] && [ -z "$demande" ]; do
    sleep 30 & wait $!
    tour=$((tour + 1))
    if demandee; then demande=oui; fi
  done
done
