#!/bin/sh
# Crée .env, ou y ajoute les mots de passe manquants. Ne remplace et n'affiche jamais une valeur existante.
#   sh deploy/secrets.sh                          sur votre machine
#   sh deploy/secrets.sh transports.exemple.fr    sur le serveur
set -eu
umask 077
cd "$(dirname "$0")/.."
domaine=${1:-}

case "$domaine" in *[!A-Za-z0-9.-]*) echo "Nom de domaine invalide" >&2; exit 1 ;; esac
command -v openssl >/dev/null || { echo "openssl est nécessaire" >&2; exit 1; }

touch .env
chmod 600 .env
if grep -q '^POSTGRES_PASSWORD=a-remplacer' .env; then
  echo "POSTGRES_PASSWORD contient encore la valeur d'exemple : remplacez-la dans .env" >&2
  exit 1
fi
# Une dernière ligne sans retour à la ligne avalerait la première valeur ajoutée.
[ -z "$(tail -c 1 .env)" ] || echo >> .env

ajoute() {
  if grep -q "^$1=." .env; then
    echo "$1 : déjà présent, conservé"
  else
    sed -i "/^$1=\$/d" .env
    printf '%s=%s\n' "$1" "$2" >> .env
    echo "$1 : ajouté"
  fi
}

for nom in POSTGRES_PASSWORD REDIS_PASSWORD API_PASSWORD; do
  ajoute "$nom" "$(openssl rand -hex 32)"
done
if grep -q '^REDIS_URL=redis://[^@]*$' .env; then
  echo "REDIS_URL n'a pas de mot de passe : pour lancer l'API hors de Docker, suivre le modèle de .env.example"
fi
if [ -n "$domaine" ]; then
  ajoute COMPOSE_FILE compose.yaml:compose.prod.yaml
  ajoute DOMAINE "$domaine"
  ajoute SAUVEGARDE_UID "$(id -u)"
  mkdir -p sauvegardes
  # Grafana : comptes de mesure dans PostgreSQL et Redis, et mot de passe du tableau de bord.
  ajoute VEILLE_PASSWORD "$(openssl rand -hex 32)"
  ajoute GRAFANA_PASSWORD "$(openssl rand -hex 16)"
  # Beszel : mot de passe du tableau de bord, et clé par laquelle il se fait reconnaître de son agent.
  ajoute BESZEL_PASSWORD "$(openssl rand -hex 16)"
  mkdir -p surveillance
  [ -s surveillance/id_ed25519 ] || ssh-keygen -q -t ed25519 -N '' -C beszel -f surveillance/id_ed25519
  printf 'systems:\n  - name: %s\n    host: veille-agent\n    port: 45876\n' "$domaine" > surveillance/config.yml
fi
