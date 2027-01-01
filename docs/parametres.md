# Modifier un paramètre

Le parc de véhicules, les gares SNCF, les clubs suivis et toutes les hypothèses chiffrées sont
stockés dans PostgreSQL et relus par le collecteur toutes les **5 minutes** (tâche `parametres`),
sans redémarrage ni redéploiement.

- **Ajouter un véhicule** (par exemple une nouvelle rame sur un modèle existant) :
  ```sql
  INSERT INTO vehicles (id, model_id, livery)
  SELECT '2131', id, 'foliage'
  FROM vehicle_models
  WHERE maker = 'CAF' AND name = 'Urbos 100X';
  ```
- **Changer un coefficient tout de suite** (chaque clé retient la ligne au plus grand `valid_from <= now()`) :
  ```sql
  INSERT INTO settings (key, valid_from, value, note)
  VALUES ('ridership.saturday', now(), '0.82'::jsonb, 'Ajustement après comptages du samedi');
  ```
- **Programmer un changement à une date future** (il s'appliquera seul à l'heure dite) :
  ```sql
  INSERT INTO settings (key, valid_from, value, note)
  VALUES ('crowding.crush', '2027-09-01 00:00:00+02', '1.3'::jsonb, 'Nouveau seuil à la rentrée');
  ```
- **Revenir en arrière** (supprimer la ligne récente pour restaurer l'entrée précédente, ou en insérer une nouvelle) :
  ```sql
  DELETE FROM settings
  WHERE key = 'ridership.saturday' AND valid_from > '2000-01-01 00:00:00+00';
  ```

**Délai de prise en compte** : 5 min au plus pour que le collecteur relise la base. Dès qu'une
valeur change, il recalcule localement (sans appel externe) la météo, les trains, les événements et
le document `relief` si besoin ; le direct et l'affluence l'appliquent au relevé suivant (~30 s),
l'API relit `relief` sous 60 s, et `clubs` prend effet au prochain relevé des matchs.

**Valeur invalide ou panne** : une clé absente, une table vide ou une valeur invalide (mauvais
type, `NaN`, part hors de `[0, 1]`, bornes non croissantes, diviseur nul ou négatif) retombe sur
la valeur par défaut du code pour **cette clé uniquement**, avec un avertissement journalisé une
seule fois tant que l'erreur ne change pas ; les autres clés continuent de s'appliquer et une clé
inconnue est ignorée avec avertissement. Si PostgreSQL est injoignable, le collecteur garde le
dernier instantané connu.
