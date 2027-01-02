# Position des rames et des bus

La TaM publie la position des véhicules toutes les 30 secondes environ, et un relevé a déjà plusieurs secondes quand il
arrive. Le collecteur calcule donc où chaque véhicule se trouve **maintenant**, et où il sera dans les 90 prochaines
secondes. Le navigateur n'a plus qu'à suivre cette trajectoire.

Cela concerne les trams, le Bustram et les bus. Un bus hors de son tracé, ou dont la ligne n'a pas de tracé publié, reste
à son dernier relevé.

```mermaid
flowchart TD
  releve["Relevé de la TaM"] --> voie{"Sur sa voie,<br>à 60 m près ?"}
  voie -->|non| brut["Position de la TaM,<br>sans trajectoire"]
  voie -->|oui| arret{"Arrêté depuis<br>90 s ou plus ?"}
  arret -->|oui| quai["Reste où il est"]
  arret -->|non| voisins{"Assez de passages<br>similaires ?"}
  voisins -->|oui| appris["Avance apprise"]
  voisins -->|non| prevu["Avance d'après les<br>prévisions de la TaM"]
  appris --> regles["Aiguillages et<br>voies uniques"]
  prevu --> regles
  quai --> regles
  regles --> ecran["Trajectoire envoyée<br>au navigateur"]
```

## 1. Trouver la bonne voie

Chaque tram et bustram est placé sur la voie de son sens (`backend/motion.py`). La Métropole publie un tracé par sens,
mais leurs noms ne sont pas fiables : on retient celui qui fait rouler à droite. Les lignes décrites par le fichier
Bustram (`bustram.json`) sont exposées comme `mode: "tram"` et `vehicle: "bustram"` (avec la précision de tracé des
trams, mais sans attente sur voie unique).

Une position devient alors une simple distance en mètres depuis le début de la voie. Un véhicule à plus de 60 m de sa
voie (dépôt, déviation) n'a pas de trajectoire : on affiche le relevé tel quel.

Les bus suivent le tracé officiel de leur ligne, sans règle d'aiguillage ni de voie unique. Leur parcours est rangé à part
(`Trip.road`, et non `Trip.route`) : l'affluence et la vue en relief ne portent que sur les trams.

Sur la ligne 13, un bus sur deux dessert « Aiguelongue - Jussieu », au fond d'une impasse de 800 m aller-retour. Le tracé
publié y entre toujours, donc les autres bus y étaient affichés avant de sembler sauter plus loin. `backend/detours.py`
retire ce détour aux courses qui n'y ont pas d'arrêt. Hors du détour, les deux variantes apprennent l'une de l'autre. En
rejouant les relevés de fin décembre, l'écart moyen de ces bus passe de 78 à 59 m. Les lignes concernées sont listées
dans `LINES` : en ajouter une demande d'abord de vérifier, dans les positions enregistrées, que ses bus évitent le détour.

## 2. Apprendre des jours passés

`backend/habits.py` cherche les 15 situations passées les plus ressemblantes et regarde où ces trams étaient ensuite.
C'est la méthode des **plus proches voisins**.

**Les exemples.** Chaque matin à 5 h 20 et à chaque démarrage, le collecteur relit les positions des 7 derniers jours et
du jour en cours. Il en tire des exemples : « à cet endroit, à cette vitesse, arrêté depuis tant de secondes, un tram
avait avancé de tant de mètres après tant de secondes ». Ils restent en mémoire, sans table dédiée. Les sauts
impossibles (plus de 19 m/s, à 15 m près) sont écartés.

**La ressemblance.** On ne compare qu'à des trams vus sur la même voie, à moins de 60 m. L'écart entre deux situations
additionne quatre différences, chacune divisée par son échelle puis mise au carré :

| Différence | Échelle | Plafond |
| --- | --- | --- |
| Distance sur la voie | 15 m | 60 m au plus |
| Vitesse | 1,5 m/s (5,4 km/h) | au-delà de 15 m/s, toutes les vitesses se valent |
| Temps déjà passé à l'arrêt | 12 s | au-delà de 60 s, toutes les durées se valent |
| Délai à prévoir | 2 s | – |

Être décalé de 15 m compte donc autant que rouler 1,5 m/s plus vite. Il n'y a pas de plage de vitesse fixe : un exemple
éloigné sur un critère peut être retenu s'il est proche sur les autres.

Un bus passe bien moins souvent au même endroit : on cherche jusqu'à 120 m, et on accepte des situations un peu moins
ressemblantes (`BUS` dans `backend/habits.py`).

**Le résultat.** Pour chaque délai de 5 à 90 secondes, on garde l'avance **médiane** des 15 voisins. Un tram ne recule
jamais d'un délai au suivant.

## 3. Le calcul de secours

Sans apprentissage utilisable, la trajectoire suit les prévisions de passage de la TaM, avec accélération, freinage et
durée habituelle d'arrêt à chaque quai. Il sert quand :

- moins de 15 exemples existent à cet endroit, ou les voisins trouvés ressemblent trop peu ;
- la voie est nouvelle ou son tracé a changé ;
- l'apprentissage n'a pas encore eu lieu (s'il échoue, le précédent continue de servir) ;
- la vitesse reçue est illisible, ou une erreur survient pour ce tram.

## 4. Les règles de circulation

Chaque tram étant prévu séparément, il faut ajouter ce que la signalisation impose.

- **Arrêt prolongé** : après 90 s sans bouger, un tram reste où il est jusqu'à ce qu'un relevé le montre reparti. Le
  terminus de départ fait exception, car l'heure prévue y renseigne mieux.
- **Voie unique** (vers Jacou, Saint-Jean-de-Védas, Juvignac, Lattes et Pérols) : deux rames opposées passent à tour de
  rôle, la seconde attend à l'entrée.
- **Aiguillages** (`backend/junctions.py`), repérés automatiquement sur les tracés : le premier tram arrivé passe,
  l'autre attend au quai précédent ou 60 m avant. À Moularès, la 4 qui remonte passe avant les 1 et 3, même si elle
  arrive jusqu'à 45 s après.

Sans nouveau relevé, un tram se fige au bout de 90 secondes. Après 10 minutes, il disparaît de la carte.

## Mesurer la précision

À chaque nouveau relevé, le collecteur compare la position reçue à celle qu'on affichait **à l'heure de ce relevé**
(`backend/accuracy.py`). Un écart positif veut dire que le tram était affiché trop en avant.

```mermaid
flowchart LR
  ecart["Écart mesuré"] --> memoire["Mémoire du collecteur<br>30 minutes"]
  memoire --> redis[("Redis<br>live:trips")]
  redis --> fiche["Courbe de la fiche"]
  ecart --> cumul["Cumul par jour,<br>ligne et méthode"]
  cumul --> base[("PostgreSQL<br>position_errors")]
  base --> grafana["Tableau Grafana"]
```

- **La fiche du véhicule** montre les 30 dernières minutes. La courbe demande au moins 5 relevés et repart de zéro
  quand le collecteur redémarre.
- **Grafana** suit l'évolution jour après jour, sans limite de durée. Il ne lit pas Redis.

### Résultats

| Mesure | Avant | Après |
| --- | --- | --- |
| Apprentissage : écart moyen | 88 m | 42 m |
| Apprentissage : écart médian | 65 m | 23 m |
| Arrêt prolongé : écart moyen des trams arrêtés depuis plus de 90 s | 218 m | 120 m |
| Aiguillages : paires de trams superposées à tort | 281 | 12 |

Ces essais sont courts, et datent de décembre 2026 : 15 minutes de flux réels le 29 pour l'apprentissage (trams 1 à 5),
la soirée du 29 pour les arrêts prolongés (45 relevés seulement), 12 heures les 30 et 31 pour les aiguillages. Certains
réglages ont été choisis sur ces mêmes données : le gain réel peut être un peu plus faible. Pour les chiffres du
moment, voir Grafana.

Pour les bus, essai sur la journée du 31 décembre 2026, après apprentissage du 26 au 30. Bus arrêtés depuis moins de 90 s,
position comparée 15 à 90 s après le relevé :

| Bus | Écart médian | Écart moyen |
| --- | --- | --- |
| Figé au dernier relevé | 261 m | 295 m |
| Vitesse constante | 121 m | 171 m |
| Apprentissage | 42 m | 71 m |

La même journée rejouée avec le code du collecteur, chaque relevé étant comparé au suivant (30 s en général), donne un
écart médian de 28 m contre 141 m pour un bus figé, et un écart moyen de 56 m contre 161 m.

Les relevés hors tracé (6 %) et les sauts impossibles en sont exclus. Dans le même essai, l'écart médian des trams est de
18 m.

Privilégier les passages vus à la même heure a été essayé, de 15 minutes à 3 heures d'écart : gain d'un mètre au plus, le
soir, et perte en dessous d'une heure. À refaire après la rentrée, avec de vrais bouchons.

### Limites connues

- La ligne 23 fait l'aller et le retour sur la même route : le sens y est parfois mal deviné (166 m d'écart moyen).
- Les bus ont été mesurés pendant les vacances scolaires : à refaire avec la circulation de la rentrée.
- La règle des aiguillages corrige l'image, pas la précision : l'écart moyen n'y change presque pas.
- Un jour de grève ou de gros travaux est appris comme un jour normal, puis disparaît au bout d'une semaine.
- Si la TaM change ses identifiants de course, le calcul de secours prend le relais le temps de réapprendre.
- La priorité de Moularès dépend de l'identifiant d'un quai ; s'il change, la règle « premier arrivé » s'applique.

## Ce que dit la fiche d'un véhicule

| `motion` dans l'API | Origine affichée |
| --- | --- |
| `learned: true` | Position apprise : prolongée d'après les passages similaires des derniers jours |
| `learned: false` | Position estimée : prolongée d'après les prévisions de la TaM |
| `held: true`, ou `motion: null` | Position de la TaM : dernier relevé, sans prolongement |
