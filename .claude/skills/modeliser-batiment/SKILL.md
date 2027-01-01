---
name: modeliser-batiment
description: Modélise en 3D un bâtiment, un monument, une station ou tout un quartier de la métropole de Montpellier dans la maquette du projet (web/maquette), du relevé IGN à la vérification dans l'application. À utiliser dès que l'utilisateur veut ajouter, refaire, corriger ou affiner un lieu de la maquette (« modélise le Corum », « lance les 10 suivants », « l'arrêt Occitanie est buggé », « il reste des murs de l'ancien bâtiment », « rajoute la tour Higher Roch », « fais le quartier Cambacérès »), même sans prononcer les mots « modéliser » ou « 3D ».
---

# Modéliser un bâtiment ou un quartier

Un lieu modélisé est un module `web/maquette/<id>.js` qui remplace le volume simple des données. Sa position et les
surfaces à retirer sont dans `monuments.json`. Les anciennes surfaces sont **cuites dans les tuiles** : tant que le
quartier n'est pas reconstruit, l'ancien et le nouveau bâtiment se superposent.

Le plus long est la reconstruction (6 à 8 min par quartier de 3 × 2 km). D'où l'ordre : tout mettre au point sur le
module seul, puis reconstruire **une seule fois**, tous les lieux ensemble.

Outils, à lancer depuis la racine du projet :

```bash
R="uv run --group maquette python -I .claude/skills/modeliser-batiment/scripts"
```

Leurs résultats vont dans `data/maquette/releves/<id>/`, hors du dépôt.

## 1. Choisir la bonne méthode

| Besoin | Méthode |
|---|---|
| Lieu reconnaissable (silhouette, façade singulière) | Module à la main : suivre ce guide |
| Bâtiment récent et banal, absent des données de 2020 | Reconstruire le quartier : la BD TOPO l'ajoute avec contour et hauteur exacts, toit plat |
| Rue ordinaire dont seules les façades comptent | Une description par façade dans `tools/facades_ecusson.txt`, puis `python -m tools.build_reliefs` |
| Projet pas encore construit | Demander d'abord ; le nom affiché porte « (à venir, année) » |

Vérifier que le lieu n'existe pas déjà : `grep -i <mot> web/maquette/monuments.json`. Plusieurs lieux sont groupés
(`pm-bassin`, `pm-parc`, `pm-recents`, `antigone-est`, `esplanade`…).

## 2. Situer et relever

```bash
$R/chercher.py "Zénith Sud" "2 place Pétrarque, Montpellier"
$R/relever.py zenith 775159 6279797 90          # est, nord, rayon en mètres
$R/rue.py zenith 775159 6279797 14 6            # hauteur visée, nombre de vues, [depuis l'année]
```

Regarder `plan.png`, `planche.png` et `rue.png`, lire `fiche.txt`. Relevés et photos de lieux différents peuvent
tourner en même temps, quatre à la fois.

- **Confirmer que c'est le bon bâtiment** en croisant photo aérienne, photos de rue et une source écrite. Le
  géocodeur renvoie parfois un homonyme ou l'entrée du site ; l'Atrium a d'abord été relevé sur le mauvais bâtiment.
- `turn` est déduit du plus grand côté. S'il ne suit pas la façade principale, relancer avec `--turn`, **avant** de
  modéliser, car toutes les coordonnées en dépendent.
- Lire les formes par des coupes, plutôt que de les deviner sur la photo :
  `$R/relever.py zenith --coupe u:0:-40:60:2 v:10:-60:40:2`
- Les sources n'ont pas la même date. LiDAR qui montre du sol nu sous un contour récent : prendre la hauteur de la
  BD TOPO, un permis ou un dossier de presse, et le dire.
- Pour une façade précise, relancer `rue.py` en visant cette façade ; pour ce que la rue ne montre pas, chercher
  photos et dossiers d'architecte sur le web. Les images servent à regarder, jamais à être plaquées ou copiées.

## 3. Écrire le module

Lire `web/maquette/atelier.js` (185 lignes, la documentation est dans les commentaires), puis **un** exemple proche :

| Type | Exemple |
|---|---|
| Hôtel particulier, cour, cloître | `fac-droit.js`, `varennes.js` |
| Église | `saint-denis.js`, `notre-dame-tables.js` |
| Château et dépendances | `flaugergues.js`, `castries.js` |
| Contemporain, mur-rideau | `atrium.js`, `higher-roch.js`, `folie-divine.js` |
| Salle, halle, grand toit | `zenith.js`, `parc-expo.js`, `tropisme.js` |
| Tribune | `philippides.js`, `stade-manoir.js` |
| Station, auvent | `occitanie.js`, `terminus-mosson.js` |
| Logements récents : baies percées, trames, loggias, balcons ondulants | `cite-creative.js`, `jardins-secrets.js`, avec les fonctions de `trame.js` |
| Ensemble de bâtiments | `grammont.js`, `cambaceres.js`, `pm-recents.js` |
| Ruine, vestige | `murviel.js` |

Squelette :

```js
// Nom : ce qui le rend reconnaissable, en une phrase.
// Contour BD TOPO, altitudes LiDAR HD ; façade sud d'après photos de rue ; autres façades supposées.
import { Atelier } from './atelier.js';

const [WALL, ROOF, G] = ['#e7dbbf', '#c99073', 27.4]; // G : altitude de la rue

export function build() {
  const a = new Atelier({ glow: 0.3 }); // stone: false pour béton, métal, enduit
  a.volume([[-20, -8], [20, -8], [20, 8], [-20, 8]], G - 1, 41, WALL, { roof: false });
  a.hip([0, 0], 40, 16, 41, 44, ROOF);
  a.facades([[-20, -8], [20, -8], [20, 8], [-20, 8]], G, 41, WALL, (long) => ({
    floors: [[1.2, 3.8, 1.3, Math.round(long / 3.7)], [5.6, 8.4, 1.3, Math.round(long / 3.7), 'p']], bands: [4.7],
  }));
  return a.done();
}
```

- Repère : u à droite, v à gauche de u, y en **altitude IGN** (pas en hauteur). Un point 3D brut est `[u, y, -v]`.
- `from` → `to` d'une façade va de **gauche à droite vue de dehors** ; inversée, elle se retrouve dans le mur.
- Fonder les volumes 0,5 à 1 m sous le sol le plus bas : un terrain en pente laisse sinon un jour.
- Priorité à la silhouette, aux toits et à la façade que l'on voit en arrivant. Une fenêtre peut être fausse de
  30 cm ; un toit faux se voit de partout.
- Du vrai relief, pas de photo collée : l'utilisateur a refusé les façades aplaties.
- Un auvent se fait en toit sur poteaux. Les données en font un bloc plein, qui cache les quais.
- Ni logo, ni enseigne, ni texte de marque. Sculptures simplifiées.
- Ordre de grandeur : 30 à 80 lignes, moins de 30 000 triangles. Au-delà, répéter les éléments avec `InstancedMesh`.

## 4. Regarder le module seul

```bash
$R/voir.py module zenith                                   # quatre côtés
$R/voir.py module zenith --vues 200:10:60:12:-30 --nuit    # cap:hauteur:distance:u:v
```

L'outil donne aussi triangles et emprise : les comparer à la fiche attrape une altitude ou un signe faux. Comparer
ensuite à `rue.png` et `planche.png`, corriger, recommencer. Deux ou trois passes suffisent en général.

## 5. Inscrire

```bash
$R/inscrire.py zenith "Zénith Sud" --contours 0 2 --distance 190 --cap 30
```

Les numéros sont ceux de `fiche.txt`. L'outil met à jour `monuments.json` et `monuments.js`, puis annonce ce que la
reconstruction retirera de chaque bâtiment et quels quartiers relancer.

- `RESTE …` est normal pour un voisin mitoyen, anormal pour le bâtiment remplacé : élargir avec
  `--rectangle u0 v0 u1 v1` et vérifier par `--verifier`. C'est ainsi que des murs fantômes sont restés au Zénith.
- Rien d'annoncé alors qu'un bâtiment est remplacé : le contour ne tombe pas dessus.
- Bâtiment en U ou à patio : le tri se fait sur le milieu de chaque toit, qui tombe alors dans la cour. S'il reste un
  toit, ajouter un petit `--rectangle` à cet endroit.
- Un contour trop large efface les voisins. Relire la liste avant de lancer.

## 6. Reconstruire, une fois pour tout le lot

```bash
nice -n 5 uv run --group maquette python -m tools.build_model -- 1_0 -1_1 > "$JOURNAL" 2>&1
```

En arrière-plan, journal dans le dossier temporaire. Deux quartiers sont calculés à la fois, environ 2 Go chacun : ne
pas lancer une seconde reconstruction en parallèle. Annoncer la durée (6 à 8 min par quartier, divisées par deux
s'il y en a plusieurs). Attendre « quartiers prêts » et un code 0. Le serveur de l'utilisateur (port 8500) lit les
fichiers directement : ne pas l'arrêter, demander seulement de recharger la page.

## 7. Vérifier dans l'application

```bash
$R/voir.py appli zenith triangle            # aussi --nuit, --heure 18
uv run pytest -q
```

Sur chaque image : pas de reste de l'ancien bâtiment, base posée au sol, voisins intacts, quais et voies dégagés,
arbres hors des murs, bonne orientation. Puis compléter le tableau des monuments de `docs/maquette.md`.

## Un quartier entier

1. Relever large (rayon 200 à 300) et lister les bâtiments. Garder à la main les 5 à 15 qui font l'image du quartier,
   laisser les autres à la BD TOPO ou aux façades décrites. Tout faire à la main coûte cher pour un gain invisible.
2. Montrer la liste à l'utilisateur, avec ce qui manque de source, avant de commencer.
3. Regrouper par îlot dans un même module (un repère, une fiche), 5 à 8 bâtiments par module.
4. Relever tout le lot d'abord, écrire ensuite, inscrire tout, reconstruire une fois.
5. Bâtiments d'orientations différentes : relever le lieu avec `--turn 0`, écrire chacun dans son propre repère et le
   poser avec `settle` (`trame.js`).
6. Identifier chaque contour avant de nommer un immeuble : surface × étages comparée à la surface publiée, étages,
   rues et orientation citées par l'architecte.
7. Quartier en chantier : dater chaque source. La photo aérienne et la BD TOPO ont souvent un an de retard.

## Économie

L'utilisateur surveille la consommation de tokens. Travailler sans sous-agents, sauf demande de sa part. Lire une
planche assemblée plutôt que six images, `fiche.txt` par extraits, un seul module d'exemple.

## Rendre compte

En français, par lieu : ce qui est **mesuré** (plan, hauteur), ce qui est **lu sur photo**, ce qui est **supposé**. La même
distinction figure dans l'en-tête du module. Citer les pages web utilisées. Ne pas annoncer « fait » avant d'avoir
regardé le lieu dans l'application après reconstruction.
