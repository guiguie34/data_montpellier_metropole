#!/bin/sh
# Une sauvegarde par jour, relue avant d'être gardée. Les anciennes ne sont effacées qu'après une réussite.
set -eu
umask 077
dossier=/sauvegardes
garder=14
trap 'exit 0' TERM INT

while :; do
  if [ -z "$(find "$dossier" -name 'transports-*.dump' -mmin -1430)" ]; then
    essai="$dossier/.en-cours"
    if pg_dump --format=custom --no-owner --file="$essai" && pg_restore --list "$essai" >/dev/null; then
      fichier="$dossier/transports-$(date -u +%Y-%m-%d-%Hh%M).dump"
      mv "$essai" "$fichier"
      echo "Sauvegarde réussie : $fichier ($(du -h "$fichier" | cut -f1))"
      # Noms datés : l'ordre alphabétique est l'ordre chronologique.
      ls -1 "$dossier"/transports-*.dump | sort -r | tail -n +$((garder + 1)) | while read -r vieux; do rm -f "$vieux"; done
    else
      echo "Échec de la sauvegarde, nouvel essai dans 15 minutes" >&2
      rm -f "$essai"
    fi
  fi
  # Date de la copie la plus récente, lue par /api/sante. Relue à chaque tour : si les copies
  # disparaissent, la date vieillit et l'alerte part.
  derniere=$(find "$dossier" -name 'transports-*.dump' | sort | tail -n 1)
  if [ -n "$derniere" ]; then
    psql -qX -v ON_ERROR_STOP=1 -v quand="$(stat -c %Y "$derniere")" <<'FIN' || echo "Date de sauvegarde non notée" >&2
INSERT INTO documents (name, body, fetched_at) VALUES ('sauvegarde', '', to_timestamp(:quand))
ON CONFLICT (name) DO UPDATE SET fetched_at = EXCLUDED.fetched_at;
FIN
  fi
  sleep 900 & wait $!
done
