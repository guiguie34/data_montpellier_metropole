#!/bin/sh
# Démarre Redis avec deux comptes. Les mots de passe passent par l'entrée standard : en argument,
# ils seraient visibles dans la liste des processus.
set -eu

for valeur in "$REDIS_PASSWORD" "$API_PASSWORD"; do
  case "$valeur" in *[!A-Za-z0-9]*) echo "Mot de passe Redis : lettres et chiffres uniquement" >&2; exit 1 ;; esac
  [ "${#valeur}" -ge 32 ] || { echo "Mot de passe Redis : 32 caractères au moins" >&2; exit 1; }
done

# L'API lit les données publiées ; elle ne peut ni les modifier, ni voir l'état interne du collecteur.
exec redis-server - <<FIN
save ""
appendonly no
maxmemory 128mb
maxmemory-policy noeviction
user default on >$REDIS_PASSWORD ~* &* +@all
user api on >$API_PASSWORD resetchannels -@all +get +hget +hgetall +exists +ping %R~live:* %R~status:* %R~tam:pause
FIN
