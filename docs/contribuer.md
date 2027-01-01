# Contribuer

## Lancer le projet

L'installation complète tient en deux commandes, données dans le
[README](https://github.com/guiguie34/data_montpellier_metropole#lancer).

### Mode développement

Lancer les services d'infrastructure et le collecteur dans Docker, puis l'API avec rechargement à chaud
sur l'hôte. `DATABASE_URL` et `REDIS_URL` sont à ajouter dans `.env` avec leurs mots de passe, sur le modèle
de `.env.example` :

```bash
docker compose up -d postgres redis migrate collector
set -a && source .env && set +a
uv run uvicorn backend.main:app --reload
```

Pour essayer avec les données du site, voir « Rafraîchir sa machine » dans le
[guide de mise en ligne](https://github.com/guiguie34/data_montpellier_metropole/blob/main/deploy/README.md#rafraîchir-sa-machine).

### Variables de `.env`

`sh deploy/secrets.sh` crée le fichier et ses mots de passe. Il ne doit jamais être publié.

| Variable | Rôle |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Base et compte du collecteur |
| `REDIS_PASSWORD` | Compte du collecteur dans Redis |
| `API_PASSWORD` | Comptes en lecture seule de l'API, dans PostgreSQL et Redis |
| `API_PORT`, `POSTGRES_PORT`, `REDIS_PORT` | Ports ouverts sur `127.0.0.1` |
| `DATABASE_URL`, `REDIS_URL` | Pour les commandes lancées hors de Docker |
| `COMPOSE_FILE`, `DOMAINE`, `SAUVEGARDE_UID` | En ligne : services ajoutés, nom de domaine, propriétaire des sauvegardes |
| `VEILLE_PASSWORD`, `GRAFANA_PASSWORD`, `BESZEL_PASSWORD` | En ligne : comptes de surveillance |

## Tester

```bash
uv run --group ridership --group maquette pytest
node --test tests/*.test.mjs
```

Les tests n'appellent aucune source externe. Ceux de PostgreSQL démarrent leur propre base temporaire.

## Proposer un changement

```mermaid
flowchart LR
  f["feature/mon-sujet"] -->|pull request| d["develop"]
  d -->|pull request| m["main"]
  m -->|à la main| s["tramontpel.fr"]
```

1. Partir de `develop`, dans une branche `feature/mon-sujet`.
2. Ouvrir une pull request vers `develop`. Rien n'est écrit directement sur `develop` ni sur `main`.
3. Une fois prêt, `develop` est fusionnée dans `main` avec « Create a merge commit ».
4. La mise en ligne reste manuelle : voir « Mettre à jour » dans le guide.

Trois règles à garder en tête :

- **Peu d'appels externes** : leur nombre ne doit jamais dépendre du nombre de visiteurs.
- **Migrations figées** : on ajoute un fichier dans `migrations/`, on ne modifie pas un ancien.
- **Aucun secret** dans le code, la base ou une pull request.

### Contrôles automatiques

| Contrôle GitHub | Ce qu'il vérifie |
| --- | --- |
| `pytest` | Tests Python et JavaScript |
| `deploiement` | Configuration de la mise en ligne : seul Caddy est ouvert, réseaux internes isolés, fichiers valides |
| `documentation` | Ce site se construit, sans lien interne cassé |
| `revue` | Relecture par Claude, qui commente la pull request |

## Modifier cette documentation

Les pages sont de simples fichiers Markdown, dans `docs/`. Pour les voir en direct pendant qu'on écrit :

```bash
uv run --only-group docs zensical serve    # puis ouvrir http://localhost:8001
```

Une route, une table, une clé Redis ou un fichier de `backend/` ajouté sans être documenté fait échouer
`tests/test_documentation.py`. Le site est publié sur GitHub Pages à chaque fusion dans `main`.
