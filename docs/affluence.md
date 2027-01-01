# Affluence : une estimation

La TaM ne publie pas l'occupation des rames. Trois niveaux sont calculés à partir de l'enquête
Origine-Destination 2015 et de la fréquentation publiée de chaque ligne, puis d'une simulation des
trams dans l'ordre de leurs passages réels. Les trains regroupent les voyageurs des gares autour de
leurs horaires réels ; concerts et matchs ajoutent leur public ; la météo joue à la marge.

Les trajets de l'enquête suivent la population autour de chaque arrêt, de 2016 à 2022. La gratuité
(fin 2023) est aussi postérieure à l'enquête : chaque motif est augmenté selon le sondage de
la [Cour des comptes](https://www.ccomptes.fr/sites/default/files/2025-11/20251128-S2025-1592-Contribution-financement-transports-collectifs-Montpellier.pdf),
puis le total est calé sur la fréquentation de 2026. La place à bord dépend de la longueur de la
rame, reconnue par son numéro et suivie de course en course (`block_id` des horaires).

Deux modèles statistiques complètent l'enquête :

- **Où** (`tools/build_ridership.py`) : pour chaque motif (travail, études, achats, loisirs), une
  régression relie les trajets de l'enquête aux lieux réels autour des arrêts (commerces, bureaux,
  universités, population…) et aux emplois du répertoire SIRENE. Elle sert seule aux lignes absentes
  de l'enquête : la ligne 5 (calée à 60 000 voyageurs/jour dans le total tram) et le Bustram A,
  ouvert en 2025, calé à 5 220 voyageurs/jour en plus (pointe publiée par la Ville de Montpellier,
  le quartier Eurêka étant en cours de livraison). À total journalier constant, deux hypothèses
  explicites complètent le modèle : un poids renforcé du motif travail vers les arrêts d'emploi
  d'Eurêka/Millénaire sur la ligne A (`LINE_A_WORK_WEIGHT`) et du motif université sur les nouveaux
  arrêts de campus au nord de la ligne 5 (`LINE_5_UNIVERSITY_WEIGHT`). Ailleurs, le modèle complète
  l'enquête, qui date : un trajet doit au plus la moitié de son estimation à l'enquête, moins s'il a
  peu de réponses (`SURVEY_TRUST`, `FEW_ANSWERS`). Ce dosage est un choix, pas une mesure.
  Le total de chaque arrêt, lui, est recalé sur l'enquête quand elle y a assez de réponses
  (`STOP_ANSWERS`), de même que ses horaires (`SCHEDULE_ANSWERS`), et la part de chaque ligne suit la population le long de son tracé depuis 2018.
  Entre arrêts voisins, habitants et commerces se partagent selon la desserte (`COMPETITION`) :
  l'hypercentre va d'abord à Comédie et à la gare Saint-Roch. À population égale, un quartier au
  revenu plus faible donne plus de voyageurs.
- **Quand** (`tools/build_season.py`) : six années de validations quotidiennes en Île-de-France,
  croisées avec les commerces et les bureaux autour de chaque station, donnent l'effet de chaque date sur les
  achats et sur les autres trajets. Aucune fête n'est listée : seuls comptent les écarts qui
  reviennent d'une année à l'autre. Le transfert de Paris à Montpellier est une hypothèse.

Survoler un tram ou un arrêt, ou déplier l'affluence dans sa fiche (« Pourquoi cette affluence ? » pour une rame,
« Affluence du quai » sous une destination pour un arrêt), montre ce qui compose l'estimation : motifs de trajet à cette date, type de jour, trains, météo, événements, voyageurs
refusés par une rame pleine, ou descendus d'un tram à terminus partiel ou d'une autre branche (la
moitié des voyageurs qui vont ailleurs le prennent quand même, par hypothèse, et attendent la suite au
dernier arrêt commun). Chaque facteur est donné en points d'un indice (100 = rame pleine ou
quai très chargé), et leur somme fait l'indice, car la simulation suit chaque cause.

Les seuils, remplissages et coefficients sont des hypothèses par défaut (`backend/parameters.py`,
reprises en tête de `ridership.py`, `context.py`, `events.py` et `crowding.py`), modifiables en base
dans `settings`. Le résultat n'a pas pu être comparé à une occupation réelle.

Aucun événement n'est saisi à la main (`backend/events.py`) :

- **Spectacles** : OpenAgenda, relu toutes les 6 h.
- **Marchés, foires, salons** : DATAtourisme, relu une fois par jour (6 h). Aucune source ne publie leur
  fréquentation : elle est déduite du nombre de chalets ou d'exposants annoncé dans le texte. Un
  événement qui n'en donne pas est ignoré. Les jours de fermeture sont respectés ; les heures
  d'ouverture, rarement publiées, sont supposées.
- **Matchs** : TheSportsDB (football, rugby, handball, volley à domicile).
- **Lieux** : position et capacité de Wikidata ; sinon capacité estimée d'après la surface du bâtiment
  (IGN), juste à un facteur 2 près. La part venant en tram baisse avec la distance à l'arrêt.

```bash
uv run --group ridership python -m tools.build_ridership
uv run --group ridership python -m tools.build_season
```
