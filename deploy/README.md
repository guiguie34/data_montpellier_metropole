# Mettre le site en ligne

Tout tient sur un seul petit serveur, avec `docker compose`. Caddy est la seule partie joignable depuis
Internet : il obtient et renouvelle le certificat HTTPS, limite le débit et sert les tuiles de la maquette.

```
Internet ── caddy ── api ── postgres, redis ── collector ── sources (TaM, SNCF, météo…)
```

Il faut un **serveur** (Debian 13 ou Ubuntu 24.04, 4 Go de mémoire au moins, 8 Go conseillés, 40 Go de disque) et un
**nom de domaine**.

## 1. Préparer le serveur

Se connecter avec une clé SSH. Chez OVH, l'utilisateur s'appelle `debian` ou `ubuntu` selon le système choisi. Vérifier que la clé fonctionne dans un
**second terminal** avant de couper les mots de passe, sinon vous perdez l'accès :

```bash
echo 'PasswordAuthentication no' | sudo tee /etc/ssh/sshd_config.d/00-cle-seulement.conf
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -i '^passwordauthentication'   # doit répondre « no »

sudo apt update && sudo apt full-upgrade -y
sudo apt install -y unattended-upgrades rsync git ufw openssl curl
sudo dpkg-reconfigure -plow unattended-upgrades    # répondre « oui » : correctifs de sécurité automatiques

sudo ufw allow 22/tcp && sudo ufw enable

# Journaux du système effacés après 30 jours, comme l'annoncent les mentions légales
sudo mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nMaxRetentionSec=30day\nMaxFileSec=1day\n' | sudo tee /etc/systemd/journald.conf.d/duree.conf
sudo systemctl restart systemd-journald
```

Installer Docker (27 ou plus récent) avec le dépôt officiel ([Debian](https://docs.docker.com/engine/install/debian/), [Ubuntu](https://docs.docker.com/engine/install/ubuntu/)),
puis `sudo usermod -aG docker "$USER"` et se reconnecter. Ce groupe équivaut à un accès root.

> Docker contourne `ufw` : un port publié par Docker est ouvert même si `ufw` le bloque. C'est pourquoi
> `compose.prod.yaml` n'ouvre que les ports 80 et 443. N'en ajoutez pas, sauf
> sur `127.0.0.1`.

## 2. Diriger le nom de domaine

Chez le vendeur du domaine, créer un enregistrement `A` vers l'adresse IPv4 du serveur, et `AAAA` vers son
adresse IPv6 s'il en a une. Attendre que `getent ahosts transports.exemple.fr` réponde avec ces adresses :
sans cela, le certificat ne peut pas être délivré.

## 3. Installer

Sur le serveur :

```bash
git clone --branch main https://github.com/guiguie34/data_montpellier_metropole.git transports
cd transports
sh deploy/secrets.sh transports.exemple.fr
mkdir -p web/maquette/tiles
```

`secrets.sh` crée `.env`, lisible par vous seul, avec des mots de passe aléatoires. Il n'affiche ni ne
remplace jamais une valeur existante. Gardez une copie de ce fichier dans votre gestionnaire de mots de passe.

Depuis la machine qui a construit la maquette (1,4 Go, absents du dépôt ; `sudo apt install rsync` si besoin) :

```bash
rsync -a --info=progress2 web/maquette/tiles/ debian@ADRESSE:transports/web/maquette/tiles/
```

Puis, sur le serveur :

```bash
docker compose config --quiet && docker compose up -d --build
```

## 4. Vérifier

```bash
docker compose ps                                   # tout « healthy » (migrate se termine, c'est normal)
curl -sI https://transports.exemple.fr | head -1    # HTTP/2 200
curl -s https://transports.exemple.fr/api/status    # âge de chaque source
```

Depuis **une autre machine**, les ports internes doivent rester fermés :

```bash
for port in 5432 6379 8000; do nc -zvw3 transports.exemple.fr $port; done    # trois échecs attendus
```

## Surveiller

### Être prévenu d'une panne

`/api/sante` répond 200 si tout va bien, 503 si les positions ont plus de 15 minutes ou si la dernière sauvegarde a
plus de 26 heures. Faire surveiller cette adresse et la page d'accueil par un service **extérieur au serveur**
(UptimeRobot, par exemple), qui envoie un e-mail.

### Serveur et conteneurs

[Beszel](https://beszel.dev) montre le processeur, la mémoire et le disque du serveur, et l'activité de chaque
conteneur. Il n'est pas ouvert sur Internet : on y accède par un tunnel SSH, depuis sa machine.

```bash
ssh -L 8090:127.0.0.1:8090 debian@ADRESSE    # laisser ouvert, puis visiter http://localhost:8090
```

L'adresse de connexion est `veille@` suivi du domaine. Le mot de passe s'affiche sur le serveur avec
`grep BESZEL_PASSWORD .env` ; il ne sert qu'à la première installation et se change ensuite dans Beszel.

### Base de données, Redis et précision

[Grafana](https://grafana.com/oss/grafana/) propose trois tableaux de bord, accessibles par un tunnel SSH :

- **Base de données et Redis** (`deploy/grafana/provisioning/dashboards/donnees.json`) : nombre de lignes et taille de
  chaque table, connexions, écritures, mémoire et clés de Redis, avec 90 jours d'historique (estimations de
  PostgreSQL via Prometheus, sans lire les tables).
- **Précision des positions** (`deploy/grafana/provisioning/dashboards/precision.json`) : écart moyen entre la position
  prévue et celle relevée ensuite par la TaM, part des relevés sous 50 m et au-delà de 200 m, comparaison entre
  positions apprises et estimées, et bilan du dernier jour par ligne. Le choix « Véhicules », en haut, passe des trams aux bus.
- **Tâches planifiées** (`deploy/grafana/provisioning/dashboards/taches.json`) : graphe des dépendances, dernier et
  prochain passage de chaque tâche, échecs et retards, âge de la dernière sauvegarde.

Pour les deux derniers, Grafana lit uniquement `position_errors`, `job_runs` et la vue `job_health`, via le compte
`transports_veille` sur un réseau interne dédié (`precision`), sans accès à Redis ni aux autres tables.

```bash
ssh -L 3000:127.0.0.1:3000 debian@ADRESSE    # laisser ouvert, puis visiter http://localhost:3000
```

Identifiant `veille`, mot de passe affiché par `grep GRAFANA_PASSWORD .env` ; comme celui de Beszel, il ne sert qu'à la
première installation. Les tableaux sont décrits dans `deploy/grafana/provisioning/dashboards/` : une modification faite
dans Grafana ne peut pas y être enregistrée, il faut l'exporter vers le fichier correspondant.

### Agir sur une tâche

Depuis le dossier du projet, sur le serveur comme en local, sans rien redémarrer :

```bash
docker compose exec collector python -m backend.jobctl liste
docker compose exec collector python -m backend.jobctl lancer ponctualite     # lance et attend le résultat
docker compose exec collector python -m backend.jobctl pause spectacles
docker compose exec collector python -m backend.jobctl reprendre spectacles
```

- `lancer` télécharge de nouveau la source, même si la copie est récente. Ctrl+C rend la main sans arrêter la tâche.
  Une tâche en pause peut être lancée : elle passe une fois et reste en pause.
- `pause` tient après un redémarrage. Le site continue avec les dernières données connues, même anciennes ; seule une
  copie absente ou illisible des horaires ou des tracés est téléchargée au démarrage. Mettre `tam-live` en pause
  vide la carte et déclenche l'alerte de `/api/sante`.
- `sauvegarde` se lance (prise en charge en 30 secondes au plus) mais ne se met pas en pause.
- `purge` n'efface rien si la dernière sauvegarde a plus de 26 heures : elle passe en échec et réessaie chaque heure.

## Mettre à jour

```bash
git pull --ff-only
sh deploy/secrets.sh transports.exemple.fr    # ajoute les secrets nouveaux, garde les autres
docker compose build --pull && docker compose pull postgres redis
docker compose up -d
docker compose up -d --force-recreate --no-deps sauvegarde veille-docker prometheus grafana
docker image prune -f
```

L'avant-dernière ligne est nécessaire : ces services lisent un fichier de `deploy/` à leur démarrage, et Docker ne
les relance pas de lui-même quand seul ce fichier change. Redis est dans le même cas : l'ajouter si `deploy/redis.sh`
a changé, le direct s'interrompt alors une minute.

À faire aussi une fois par mois sans changement du code : les images reçoivent des correctifs de sécurité.
Les versions de Caddy (`deploy/caddy/Dockerfile`), de Beszel, de Grafana, de Prometheus et de ses deux
services de mesure (`compose.prod.yaml`) sont figées et se changent à la main.

## Sauvegardes

Une copie de la base est faite chaque jour dans `sauvegardes/`, relue, et les 14 dernières sont gardées.
Le service `sauvegarde` devient `unhealthy` si la dernière a plus de 26 heures.

**Elles sont sur le même serveur que la base : s'il disparaît, elles aussi.** Copiez-les ailleurs, par
exemple chaque jour depuis chez vous :

```bash
rsync -a debian@ADRESSE:transports/sauvegardes/ ~/sauvegardes-transports/
```

### Restaurer

Cette commande **efface la base actuelle**. Elle sert aussi à emporter sur le serveur l'historique déjà
collecté ailleurs.

```bash
docker compose stop api collector sauvegarde
docker compose exec -T postgres sh -ec '
  dropdb --force --if-exists -U "$POSTGRES_USER" "$POSTGRES_DB"
  createdb -U "$POSTGRES_USER" "$POSTGRES_DB"
  pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"
' < sauvegardes/transports-AAAA-MM-JJ-HHhMM.dump
docker compose run --rm migrate    # rend ses droits au compte de l'API
docker compose up -d
```

Pour créer une sauvegarde à la main, ici ou sur votre machine :

```bash
docker compose exec -T postgres sh -c 'pg_dump -Fc --no-owner -U "$POSTGRES_USER" "$POSTGRES_DB"' > ma-copie.dump
```

### Rafraîchir sa machine

Pour essayer avec les données du site, depuis **votre machine** :

```bash
sh deploy/rafraichir-local.sh debian@ADRESSE ~/.ssh/ma_cle
```

Le script copie la dernière sauvegarde du serveur, qui n'est que lu, la charge à côté de la base locale, demande
confirmation, puis échange les deux. Les mots de passe de `.env` ne changent pas. Il refuse de tourner sur le
serveur. Pour ne plus taper l'adresse, l'écrire dans `.env` :

```
SERVEUR=debian@ADRESSE
SERVEUR_CLE=~/.ssh/ma_cle
```

La base remplacée est gardée dans `sauvegardes/local-….dump` (les 3 dernières). Pour la reprendre, suivre
« Restaurer » ci-dessus avec ce fichier, en arrêtant seulement `api` et `collector`.

## Ce qui protège le site

| Risque | Protection |
| --- | --- |
| Trop de requêtes | 600 appels API et 6 000 requêtes par minute et par adresse (`deploy/caddy/Caddyfile`), 200 requêtes simultanées |
| Faille dans l'API | Comptes en lecture seule (une seule table de la base), aucun accès à Internet, disque en lecture seule |
| Source externe piégée ou en panne | Taille et durée des téléchargements bornées, HTTPS obligatoire même après une redirection |
| Faille dans un tableau de bord | Fermés à Internet, avec des comptes qui voient des statistiques et la seule table `position_errors` (sans accès à Redis pour Grafana) ; Docker n'est lisible que par un filtre à trois adresses (`deploy/caddy/docker.Caddyfile`) |
| Script injecté dans une page | Seuls nos scripts sont autorisés (`Content-Security-Policy`) |
| Panne ou erreur de manipulation | Redémarrage automatique, sauvegarde quotidienne |

Ces limites n'arrêtent pas une attaque massive venant de milliers d'adresses : elle relève de l'hébergeur.

## En cas de problème

| Symptôme | À regarder |
| --- | --- |
| Pas de certificat | `docker compose logs caddy` : domaine mal dirigé ou port 80 fermé |
| « 429 » pour un visiteur | Limite de débit atteinte ; `Retry-After` indique l'attente |
| Direct figé | `docker compose logs --tail 50 collector` et `/api/status` |
| Mot de passe à changer | Redis et API : vider la valeur dans `.env`, relancer `secrets.sh`, puis `docker compose up -d`. PostgreSQL : le changer d'abord dans la base (`ALTER ROLE`), puis dans `.env` |
