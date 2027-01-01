# Documentation de Tramontpel

[Tramontpel](https://tramontpel.fr) montre en direct les trams et les bus de la métropole de Montpellier : où ils sont,
à quelle heure ils passent et s'ils sont chargés. C'est un projet indépendant, sans lien avec la TaM.

## Par où commencer

| Je veux… | Page |
| --- | --- |
| Comprendre comment tout s'assemble | [Architecture](architecture.md) |
| Savoir comment une rame est placée entre deux relevés | [Position des rames](positions.md) |
| Savoir d'où vient l'affluence, et ce qu'elle vaut | [Affluence](affluence.md) |
| Connaître les vues du site | [Les cinq vues](vues.md) et [La maquette 3D](maquette.md) |
| Trouver une table, une clé Redis ou une source | [Données](donnees.md) |
| Changer un coefficient sans redéployer | [Modifier un paramètre](parametres.md) |
| Lire les données depuis un script | [API HTTP](api.md) |
| Lancer le projet et proposer un changement | [Contribuer](contribuer.md) |
| Installer le site sur un serveur | [Guide de mise en ligne](https://github.com/guiguie34/data_montpellier_metropole/blob/main/deploy/README.md) |

## Mesuré, estimé ou inventé

- **Publié par la TaM** : le dernier relevé de chaque véhicule, les prévisions de passage, les infos trafic.
- **Calculé** : la position entre deux relevés. Son écart est mesuré en continu et visible sur la fiche du véhicule.
- **Estimé sans vérification possible** : l'affluence. La TaM ne publie pas l'occupation des rames.
- **Inventé** : une partie du décor de la maquette, comme les fenêtres ou le mobilier des stations.
