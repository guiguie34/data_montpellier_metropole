#!/bin/sh
# Remplace la base de votre machine par la dernière sauvegarde du serveur, qui n'est que lu.
#   sh deploy/rafraichir-local.sh debian@ADRESSE [clé SSH]
# Sans argument : SERVEUR et SERVEUR_CLE sont lus dans .env.
set -eu
umask 077
cd "$(dirname "$0")/.."

arret() { echo "$*" >&2; exit 1; }
valeur() { [ ! -f .env ] || sed -n "s/^$1=//p" .env | tail -n 1; }

case "${COMPOSE_FILE:-$(valeur COMPOSE_FILE)}" in
  *compose.prod.yaml*) arret "Refusé : ce dossier est celui du site en ligne, sa base serait effacée." ;;
esac
serveur=${1:-$(valeur SERVEUR)}
cle=${2:-$(valeur SERVEUR_CLE)}
case "$serveur" in
  "") arret "Usage : sh deploy/rafraichir-local.sh debian@ADRESSE [clé SSH]" ;;
  -*) arret "Adresse invalide : $serveur" ;;
esac
# Dans .env, le raccourci ~ n'est pas traduit par le shell.
case "$cle" in \~/*) cle="$HOME/${cle#??}" ;; esac
[ -z "$cle" ] || [ -r "$cle" ] || arret "Clé SSH introuvable : $cle"

base() { docker compose exec -T postgres "$@"; }
base sh -c 'pg_isready -q -U "$POSTGRES_USER"' </dev/null \
  || arret "PostgreSQL ne tourne pas ici : lancer « docker compose up -d » d'abord."

mkdir -p sauvegardes
prod=sauvegardes/prod.dump
locale=sauvegardes/local-$(date +%Y-%m-%d-%Hh%M%S).dump
arrete=non
chargee=non
fin() {
  code=$?
  if [ "$chargee" = oui ]; then base sh -c 'dropdb --force --if-exists -U "$POSTGRES_USER" rafraichie' </dev/null || true; fi
  rm -f "$prod.en-cours" "$locale.en-cours"
  if [ "$arrete" = oui ]; then docker compose start api collector || true; fi
  exit "$code"
}
trap fin EXIT
trap 'exit 130' INT TERM

echo "1/5 Copie de la dernière sauvegarde du serveur"
ssh ${cle:+-i "$cle"} "$serveur" '
  f=$(ls -1 transports/sauvegardes/transports-*.dump | tail -n 1) && echo "    $f" >&2 && cat "$f"
' > "$prod.en-cours" </dev/null
base pg_restore --list < "$prod.en-cours" >/dev/null || arret "Sauvegarde illisible, rien n'a changé."
mv "$prod.en-cours" "$prod"

echo "2/5 Chargement à côté de la base actuelle"
chargee=oui
base sh -ec '
  dropdb --force --if-exists -U "$POSTGRES_USER" rafraichie 2>/dev/null
  createdb -U "$POSTGRES_USER" rafraichie
  pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d rafraichie
' < "$prod" || arret "Chargement impossible, la base actuelle est intacte."
for nom in $(base sh -c 'psql -U "$POSTGRES_USER" -d rafraichie -Atc "SELECT name FROM schema_migrations"' </dev/null); do
  [ -f "migrations/$nom" ] || arret "Le code d'ici est plus ancien que le site ($nom manque) : faire « git pull » d'abord."
done
echo "    passages, dernier jour : $(base sh -c \
  'psql -U "$POSTGRES_USER" -d rafraichie -At -F ", " -c "SELECT count(*), max(service_day) FROM passages"' </dev/null)"

if [ -t 0 ]; then
  printf 'Remplacer la base locale ? Une copie sera gardée. [oui/non] '
  read -r reponse
  [ "$reponse" = oui ] || arret "Abandon, la base actuelle est intacte."
fi

echo "3/5 Copie de la base locale : $locale"
docker compose stop api collector
arrete=oui
base sh -c 'pg_dump -Fc --no-owner -U "$POSTGRES_USER" "$POSTGRES_DB"' </dev/null > "$locale.en-cours"
mv "$locale.en-cours" "$locale"

echo "4/5 Échange des deux bases"
# Renommer avant de supprimer : à tout moment, une base complète porte le bon nom.
base sh -ec '
  dropdb --force --if-exists -U "$POSTGRES_USER" remplacee 2>/dev/null
  psql -qX -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v base="$POSTGRES_DB" >/dev/null <<FIN
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :'\''base'\'';
BEGIN;
ALTER DATABASE :"base" RENAME TO remplacee;
ALTER DATABASE rafraichie RENAME TO :"base";
COMMIT;
FIN
  dropdb --force -U "$POSTGRES_USER" remplacee
' </dev/null
chargee=non

echo "5/5 Redémarrage"
# Les migrations manquantes passent ici, et le compte de l'API retrouve ses droits.
docker compose up -d --build
arrete=non
# shellcheck disable=SC2012 # noms datés, écrits par ce script
ls -1 sauvegardes/local-*.dump | sort -r | tail -n +4 | while read -r vieille; do rm -f "$vieille"; done
echo "Terminé. Pour revenir en arrière : voir « Rafraîchir sa machine » dans deploy/README.md, avec $locale"
