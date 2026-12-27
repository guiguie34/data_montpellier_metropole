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
  sleep 900 & wait $!
done
