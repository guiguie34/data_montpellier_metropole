# Tramontpel

**[tramontpel.fr](https://tramontpel.fr)** · [Documentation](https://guiguie34.github.io/data_montpellier_metropole/)

Position en temps réel des trams et bus de la métropole de Montpellier, sur une carte.
Une seule application pour le web et le mobile : c'est une PWA, installable depuis le navigateur.
La ligne A (Bustram) y est traitée au même rang que les cinq lignes de tramway : affichée dès l'ouverture, suivie en continu et dotée d'une estimation d'affluence.

- Véhicules en direct (relevés toutes les 30 s par le collecteur, trajectoires lissées dans le navigateur), lignes de tram côte à côte sur les troncs communs, affluence par lueur autour des rames, destination, retard, prochains arrêts et modèle du véhicule
- Prochains départs à chaque arrêt et affluence estimée des quais
- Recherche d'une ligne ou d'un arrêt, filtres tram / bus / ligne (bus masqués au départ)
- Infos trafic, géolocalisation, ambiances nuit et jour commutables
- Quatre autres vues : flux de voyageurs en relief, ville déformée par le temps de trajet, ponctualité habituelle et maquette 3D

L'affluence est une **estimation** : la TaM ne publie pas l'occupation des rames. Projet indépendant, sans lien avec la TaM.

## Lancer

Prérequis : Docker Compose (et [uv](https://docs.astral.sh/uv/) pour développer ou lancer les tests sur l'hôte).

```bash
sh deploy/secrets.sh   # crée .env, ou y ajoute les mots de passe manquants
docker compose up --build
```

Puis ouvrir http://localhost:8000. Les ports publiés sur `127.0.0.1` sont réglables dans `.env`
(`API_PORT`, `POSTGRES_PORT`, `REDIS_PORT`, par défaut 8000, 5432, 6379) — utile sous WSL si Windows
réserve le port 8000.

Pour mettre le site en ligne sur un serveur (HTTPS, limite de débit, sauvegardes) : [deploy/README.md](deploy/README.md).

La maquette 3D a besoin de tuiles à produire une fois, absentes du dépôt : [comment faire](docs/maquette.md#monuments).

Lancer les tests :

```bash
uv run --group ridership --group maquette pytest
node --test tests/*.test.mjs
```

## Installer sur un téléphone

L'installation et la géolocalisation exigent que l'application soit servie en **HTTPS**
(`localhost` fait exception). Une fois en ligne : « Ajouter à l'écran d'accueil » dans Safari ou Chrome.

## Documentation

| Page | Contenu |
| --- | --- |
| [Architecture](docs/architecture.md) | Vue d'ensemble, tâches du collecteur, rôle de chaque fichier |
| [Position des rames](docs/positions.md) | Apprentissage, aiguillages, mesure de la précision |
| [Affluence](docs/affluence.md) | Comment elle est estimée, et ses limites |
| [Les cinq vues](docs/vues.md) | Relief, élastique, ponctualité |
| [La maquette 3D](docs/maquette.md) | Ce qui est réel ou inventé, monuments, fabrication des tuiles |
| [Données](docs/donnees.md) | Tables, clés Redis, durées de conservation, sources |
| [Modifier un paramètre](docs/parametres.md) | Véhicules, coefficients et seuils, sans redéployer |
| [API HTTP](docs/api.md) | Routes et réponses |
| [Contribuer](docs/contribuer.md) | Développement, tests, branches, contrôles GitHub |
| [Mise en ligne](deploy/README.md) | Serveur, surveillance, sauvegardes |

## Licences

Le code est sous licence [MIT](LICENSE). Les données dérivées restent sous la licence de leurs sources :

- `web/maquette/stations.json` et `web/elastique/city.json` : ODbL, © contributeurs OpenStreetMap ;
- `backend/ridership.json` et `backend/season.json` : ODbL, sources citées dans « Données » ;
- `web/vendor/` : licences d'origine, jointes à chaque bibliothèque.

La licence MIT ne donne aucun droit sur les œuvres architecturales représentées dans la maquette, ni sur le nom
« Tramontpel » et son logo (`web/icons/`) : ils ne peuvent pas être repris pour un autre service sans accord.
