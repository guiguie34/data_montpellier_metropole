# Les cinq vues

| Vue | Adresse | Ce qu'elle montre |
| --- | --- | --- |
| En direct | `/` | Véhicules, affluence, prochains départs et infos trafic sur la carte |
| Relief | `/relief/` | Flux de voyageurs estimé au fil de la journée |
| Élastique | `/elastique/` | La ville redessinée selon le temps de trajet |
| Ponctualité | `/ponctualite/` | Heure de passage habituelle par rapport à l'horaire |
| Correspondance | `/correspondance/` | Chances de réussir un changement entre deux lignes |
| Maquette | `/maquette/` | La métropole en 3D, décrite [à part](maquette.md) |

S'y ajoutent deux pages de texte, `/a-propos/` et `/mentions-legales/`, et une page par arrêt et par ligne.

## La recherche et les modes

La recherche (`web/search.js`) donne les arrêts d'abord, avec leurs lignes : ceux dont le nom commence par le texte
tapé, puis les arrêts de tram avant ceux de bus. Un numéro exact (« 13 », « bus 15 ») met la ligne en tête.

« Trams » et « Bus » choisissent les véhicules affichés. En mode « Bus », les tracés du réseau apparaissent en
filigrane, sauf ceux qui ne sont connus que d'arrêt en arrêt (Amigo, 91) : leurs traits droits couperaient à travers
la ville. Ils restent visibles quand la ligne est choisie seule.

## Le résumé du réseau

Sans sélection, le panneau dit si le réseau est calme ou chargé, combien de véhicules roulent et combien ont 2 minutes
de retard ou plus. Chaque ligne de tram a une jauge remplie selon l'affluence moyenne de ses véhicules ; le mot dessous
est la moyenne de leurs niveaux. Le « ? » explique les jauges et les halos de la carte.

Toucher une ligne montre son fil (`web/thread.js`) : le tracé déroulé entre les terminus, une voie par sens, avec les
fourches de la ligne 3 et un arrêt connu comme repère. Une flèche est un véhicule ; son halo suit l'affluence et un
contour orange signale un retard. La ligne 4, en boucle, affiche « Sens A » et « Sens B » d'après le nom donné par la TaM.

## Les fiches de la vue en direct

- **Arrêt** : une ligne par terminus et par sens, triées par prochain départ. La TaM écrit un même terminus de
  plusieurs façons (« Ch Gaulle Via Aig », « Charles de Gaulle ») : c'est l'arrêt final qui compte, et l'itinéraire est
  signalé à part (« via Aiguelongue »). Chacune donne l'affluence de la prochaine
  rame et du quai, et le retard s'il y en a un. Déplier une ligne montre tous ses départs et le détail du quai. Au-delà d'une ligne desservie, des pastilles filtrent la liste.
  Sur certaines lignes (la 5 vers Clapiers, la 1 vers Mosson…), la TaM n'annonce que le départ du terminus tant que
  le tram n'est pas parti. L'heure de passage est alors ce départ plus le temps de trajet prévu, avec la mention
  « horaire prévu » et sans affluence.
  Si la TaM ne publie aucune course d'une ligne, ses départs des deux prochaines heures viennent des horaires, avec une
  phrase qui le dit. Sur une ligne suivie, une course absente du flux n'est pas ajoutée : elle est peut-être supprimée.
- **Rame ou bus** : prochain arrêt et affluence, puis le parcours restant façon plan de ligne. Les arrêts lointains,
  l'origine de la position et le modèle sont repliés.

La fiche d'arrêt est la même dans la maquette ; celle des rames y garde sa présentation.

## Les pages des arrêts et des lignes

`/arret/corum/` et `/ligne/1/` donnent les horaires du jour, la fréquence, les temps de trajet et la ponctualité. Le
serveur les écrit en entier (`backend/pages.py`) : elles se lisent sans JavaScript, et un moteur de recherche les
comprend, ce que la carte ne permet pas. Seuls les prochains passages sont ajoutés par le navigateur.

- Chaque ligne et chaque arrêt, tram ou bus, a la sienne, à partir de `network`, `timetable` et `tram_schedule` ; un
  nouvel arrêt la reçoit, avec sa place dans `/sitemap.xml`, sans rien faire.
- L'adresse vient du nom, sans accents. Si deux arrêts portent le même nom, celui du tram garde l'adresse simple et
  l'autre y ajoute son numéro. La carte ne connaît que les numéros : `/arret/41131/` renvoie vers `/arret/corum/`.
- Une ligne sans départ ce jour-là (Amigo un lundi, par exemple) garde sa page, qui le dit.
- La ponctualité est la part des passages entre une minute d'avance et trois minutes de retard, tous types de jour
  réunis. Elle n'apparaît qu'à partir de 30 mesures.
- Le service worker ne les garde pas : elles seraient fausses dès le lendemain.

La carte s'ouvre aussi sur une ligne : `/?ligne=3`.

## La vue en relief

`/relief/` est une page séparée, avec sa propre interface. Le flux de voyageurs estimé y est élevé
en murs le long des lignes ; les trams en direct roulent sur la crête. On remonte ou descend la
journée avec le profil du bas, et l'éclairage suit le vrai lever et coucher du soleil. Le mode
« Chaleur » montre à plat l'activité des arrêts.

100 désigne le tronçon (ou l'arrêt, en mode chaleur) le plus chargé de la journée affichée : ce
n'est pas un taux de remplissage. Adresse directe : `/relief/?h=18&mode=chaleur`.

## La ville élastique

`/elastique/` redessine Montpellier selon le temps de trajet depuis un point que l'on déplace à la
main. Chaque lieu garde sa direction ; sa distance devient un nombre de minutes. Un anneau vaut dix
minutes.

- Les temps viennent des horaires **prévus** du jour (`/api/timetable`), trams et bus, marche
  (4,5 km/h, 20 % de détours) et correspondances comprises. Les retards en direct ne comptent pas.
- « Sans attente » : on part juste à temps, c'est le trajet le plus court de la demi-heure.
  « Attente moyenne » ajoute l'attente à l'arrêt de départ (moyenne de huit départs).
- Le calcul se fait dans le navigateur (`web/elastique/journeys.js`), la déformation dans `sheet.js`.
- Les arrêts sont dessinés à leur temps calculé (écart médian inférieur à 0,2 minute). Entre eux, la
  carte est interpolée : les rues sont une image de la ville, pas un temps à lire, et peuvent se
  chevaucher.
- Les voies de tram et le trajet affiché ne passent pas par cette interpolation (`tracks.js`) : chaque
  point du tracé a son propre temps, qui progresse d'un arrêt au suivant.
- Fond de ville : `uv run python -m tools.build_city` le refait (OpenFreeMap, données OpenStreetMap).

Adresse directe : `/elastique/?de=Mosson&h=23&trams&attente`.

## La ponctualité

`/ponctualite/` montre, pour un arrêt, une ligne de tram ou de bus, une direction et un type de jour,
à quelle heure le véhicule passe habituellement par rapport à l'horaire prévu (`/api/punctuality/{station_id}`).

- **Dix types de jour jamais mélangés** : semaine, samedi et dimanche en période scolaire, petites vacances
  ou vacances d'été (période contenant le 14 juillet), plus les jours fériés. Une date hors du calendrier
  scolaire embarqué est laissée de côté avec un avertissement.
- **Calcul quotidien (`ponctualite`, 5 h 10 Paris)** : pour chaque type, le collecteur retient jusqu'à 30
  jours de service terminés les plus récents ayant des passages, écarte les courses annulées, les
  arrêts ignorés, les arrivées au terminus et les écarts au-delà de ±30 min, puis rattache chaque passage
  au départ de référence le plus proche à 2 min près au plus (au plus un passage par jour et par départ).
  Le sens est donné par l'arrêt suivant : la TaM réécrit les noms de terminus au fil des périodes, et la
  ligne 4 porte le même dans les deux sens. La page y écrit « Sens A » ou « Sens B », d'après le code de sens du GTFS.
  Les départs de référence viennent du jour le plus récent, complété par les quatre précédents du même type :
  une panne d'un jour n'efface donc rien.
  Le résultat remplace le type dans `typical_delays` en une transaction. L'heure réelle retenue est la
  dernière estimation publiée par la TaM avant le passage.
- **Bus de banlieue** : la TaM ne donne pas leur retard, seulement l'heure de passage. Le collecteur complète donc
  d'abord l'heure prévue (`planned_at`) depuis le GTFS, jusqu'à 30 jours en arrière. Une course dont tous les passages
  tombent à la seconde de l'horaire n'est pas suivie en réalité (lignes 21, 22, 30, 36, 44, 46 et 47) : elle est
  laissée de côté, sinon ces bus paraîtraient toujours à l'heure.
- **Affichage** : un départ jamais observé n'a que son horaire prévu (aucun nuage ni médiane) ; entre 1 et 9 jours, les
  bornes réelles (min et max) ; à partir de 10 jours, le conseil « 9 jours sur 10 » (10e et 90e centiles). L'heure
  conseillée est arrondie vers le bas à la minute et ne dépasse jamais l'heure prévue : un tram souvent en retard
  peut passer à l'heure. Sous 3 jours, la table n'a pas de résumé : l'API le calcule depuis les retards gardés. Pour le type du jour courant, les
  départs affichés sont ceux de l'horaire publié (`timetable` et `tram_schedule`), chacun avec son historique s'il existe.
- **Attente réelle** (`web/ponctualite/attente.js`) : un retard ne se sent pas si le véhicule d'avant a le même. Pour
  un départ et un jour relevé, le bloc compare l'écart avec le véhicule passé juste avant à l'écart prévu. Le bilan du
  sens donne le retard moyen et l'attente en plus pour qui arrive au hasard (somme des carrés des écarts, divisée par
  deux fois leur somme). Si le départ d'avant n'a pas été relevé, il le dit au lieu d'annoncer un trou. Quand les
  passages sont espacés de plus de 15 min, on vise un horaire : le bloc ne donne que l'avance ou le retard du jour choisi.
- **Nuit** : les trams circulent jusque vers 2 h 50 les nuits de vendredi et de samedi. Ils comptent pour la veille, le
  jour de service changeant à 5 h. La bande de la journée s'allonge jusqu'au dernier départ.
- **Exclure un jour anormal** (grève, panne générale…) : le 1er mai de chaque année est exclu d'office
  dans le code ; pour tout autre jour, ajouter une ligne dans `excluded_days` :
  ```sql
  INSERT INTO excluded_days (day, reason)
  VALUES ('2027-03-18', 'Grève nationale')
  ON CONFLICT (day) DO UPDATE SET reason = EXCLUDED.reason;
  ```

Adresse directe : `/ponctualite/?arret=Corum`.

## La correspondance

`/correspondance/` dit si un changement tient. L'écran fait partie de la ponctualité : l'onglet reste le même, et deux
volets passent de l'un à l'autre (« À un arrêt », « Avec un changement »). Il n'appelle que `/api/punctuality`.

- **Trois étapes** : où l'on change, avec quoi on arrive, avec quoi on repart. Chaque étape remplie se replie et se
  rouvre d'un toucher. Les choix sont dans l'adresse : Retour revient à l'étape d'avant, et la page se partage.
- **Calcul** (`web/correspondance/calcul.js`) : les passages relevés les mêmes jours sont croisés. Un changement est tenu
  s'il reste le temps de changer ; « sauvé » veut dire que le premier arrivait trop tard, mais que le second était en
  retard lui aussi. La part sur 100 réunit tous les changements de même marge prévue, à une minute près, à partir de 30 cas.
- **Estimation** : les jours du changement précis sont mélangés aux changements semblables, qui pèsent comme 16 jours.
  Quatre jours ne suffisent pas à juger un changement : en prédisant chaque jour par les autres (28 au 31 décembre 2026,
  166 000 cas), ce mélange se trompe moins que les jours seuls, et un peu moins que les semblables seuls.
- **Arrêts voisins** : jusqu'à quatre arrêts à moins de 250 m, s'ils apportent une ligne de plus (Gare Saint-Roch et
  République).
- **Temps pour changer** : au moins 1 min. Quand les lignes s'arrêtent à des endroits différents, d'un même arrêt ou de deux
  voisins, c'est la distance à vol d'oiseau entre ces endroits (`places` de `/api/network`), augmentée de 30 %, à 75 m par
  minute, arrondie à la minute du dessus. Un obstacle sur le chemin n'est pas connu.
- **Limite** : un véhicule qui finit sa course à l'arrêt n'est pas proposé comme premier trajet, car la ponctualité
  ne mesure que les départs.

Adresse directe : `/correspondance/?arret=Corum`.
