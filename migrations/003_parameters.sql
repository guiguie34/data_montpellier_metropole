CREATE TABLE vehicle_models (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  maker text NOT NULL,
  name text NOT NULL,
  energy text,
  length real,
  years text
);

CREATE TABLE vehicles (
  id text PRIMARY KEY,
  model_id int NOT NULL REFERENCES vehicle_models,
  livery text
);

CREATE TABLE rail_stations (
  id text,
  stop_key text,
  boarding_share real NOT NULL,
  alighting_share real NOT NULL,
  PRIMARY KEY (id, stop_key)
);

CREATE TABLE clubs (
  name text PRIMARY KEY
);

CREATE TABLE settings (
  key text,
  valid_from timestamptz,
  value jsonb NOT NULL,
  note text,
  PRIMARY KEY (key, valid_from)
);

-- Parc initial (trams et bus TaM)
WITH series(spec, maker, name, energy, length, years) AS (
  VALUES
    ('2001-2011 2013-2030', 'Alstom', 'Citadis 401', 'Électrique', 40.9::real, '1999-2002'),
    ('2031-2033 2041-2064', 'Alstom', 'Citadis 302', 'Électrique', 32.5::real, '2006-2007'),
    ('2070-2099', 'Alstom', 'Citadis 402', 'Électrique', 42::real, '2011-2014'),
    ('2101-2130', 'CAF', 'Urbos 100X', 'Électrique', 43.7::real, '2025-2026'),
    ('166-201', 'Irisbus', 'Citelis 12 GNV', 'Gaz naturel', NULL::real, '2008-2013'),
    ('202-232 234-293', 'Iveco Bus', 'Urbanway 12 GNV', 'Gaz naturel', NULL::real, '2015-2023'),
    ('701-712', 'MAN', 'Lion''s City 12 E', 'Électrique', NULL::real, '2025'),
    ('733 735 762-764 767 770 781-782 867 883', 'Heuliez Bus', 'GX 327', NULL::text, NULL::real, '2008-2012'),
    ('661-665 792-793 806', 'Heuliez Bus', 'GX 337', NULL::text, NULL::real, '2014-2016'),
    ('910', 'Irisbus', 'Citelis 12', NULL::text, NULL::real, '2012'),
    ('809-810 864 866 874', 'Irisbus', 'Crossway LE', NULL::text, NULL::real, '2009-2011'),
    ('401-407 409-411 413-422 424-425 430 680 697-699 771-773 906-909 6180', 'Iveco Bus', 'Crossway LE City', NULL::text, NULL::real, '2016-2026'),
    ('656-659', 'Mercedes-Benz', 'Citaro C2 Hybrid', 'Hybride', NULL::real, '2020-2022'),
    ('630-635', 'Mercedes-Benz', 'Conecto LF', NULL::text, NULL::real, '2026'),
    ('856 858', 'Scania', 'Citywide LE', NULL::text, NULL::real, '2015'),
    ('848', 'Scania', 'Citywide LE Ethanol', 'Éthanol', NULL::real, '2020'),
    ('740 742 745', 'Solaris', 'Urbino 12', NULL::text, NULL::real, '2010-2012'),
    ('868 876', 'Mercedes-Benz', 'Citaro K', NULL::text, NULL::real, '2009-2011'),
    ('681 684-685 687 689 691 693', 'Altas', 'CityLine', NULL::text, NULL::real, '2016-2026'),
    ('778', 'Citroën', 'Spacetourer', NULL::text, NULL::real, '2021'),
    ('796', 'Dietrich', 'City 29', NULL::text, NULL::real, '2025'),
    ('774 794', 'Durisotti', 'Novibus', NULL::text, NULL::real, '2013-2014'),
    ('682', 'Erener', 'Efes Citybus', NULL::text, NULL::real, '2024-2026'),
    ('783-784', 'Renault', 'Master III', NULL::text, NULL::real, '2013-2015'),
    ('9250', 'Renault', 'Trafic II', NULL::text, NULL::real, '2010'),
    ('688', 'Mercedes-Benz', 'Sprinter City 45', NULL::text, NULL::real, '2022'),
    ('797-798', 'Mercedes-Benz', 'Sprinter City 65', NULL::text, NULL::real, '2010-2013'),
    ('769 775 780', 'Heuliez Bus', 'GX 327', NULL::text, NULL::real, NULL::text),
    ('655', 'Mercedes-Benz', 'Citaro C2 Hybrid', 'Hybride', NULL::real, NULL::text),
    ('642 650', 'Mercedes-Benz', 'Citaro Facelift', NULL::text, NULL::real, NULL::text),
    ('676', 'Irisbus', 'Citelis 12', NULL::text, NULL::real, NULL::text),
    ('746 748-749', 'Irisbus', 'Crossway', NULL::text, NULL::real, NULL::text),
    ('877', 'Irisbus', 'Crossway LE City', NULL::text, NULL::real, NULL::text),
    ('10001-10002', 'Irisbus', 'Crossway LE Line', NULL::text, NULL::real, NULL::text),
    ('7 785-786', 'Ford', 'Transit', NULL::text, NULL::real, '2011')
),
liveries(livery, spec) AS (
  VALUES
    ('swallows', '2001-2011 2013-2030'),
    ('flowers', '2050-2064 2093-2097'),
    ('reef', '2073-2089'),
    ('gold', '2031-2033 2041-2045'),
    ('foliage', '2101 2103-2112 2115-2117 2120-2121'),
    ('black', '2046-2049 2070-2072 2090-2092 2098-2099 2102 2124-2130'),
    ('white', '2113-2114 2118-2119 2122-2123')
),
inserted_models AS (
  INSERT INTO vehicle_models (maker, name, energy, length, years)
  SELECT maker, name, energy, length, years FROM series
  RETURNING id, maker, name, energy, length, years
),
vehicle_nums AS (
  SELECT
    generate_series(
      split_part(part, '-', 1)::int,
      COALESCE(NULLIF(split_part(part, '-', 2), ''), split_part(part, '-', 1))::int
    )::text AS id,
    m.id AS model_id
  FROM series s
  JOIN inserted_models m
    ON m.maker = s.maker
   AND m.name = s.name
   AND m.energy IS NOT DISTINCT FROM s.energy
   AND m.length IS NOT DISTINCT FROM s.length
   AND m.years IS NOT DISTINCT FROM s.years
  CROSS JOIN LATERAL regexp_split_to_table(s.spec, '\s+') AS part
),
livery_nums AS (
  SELECT
    generate_series(
      split_part(part, '-', 1)::int,
      COALESCE(NULLIF(split_part(part, '-', 2), ''), split_part(part, '-', 1))::int
    )::text AS id,
    l.livery
  FROM liveries l
  CROSS JOIN LATERAL regexp_split_to_table(l.spec, '\s+') AS part
)
INSERT INTO vehicles (id, model_id, livery)
SELECT v.id, v.model_id, l.livery
FROM vehicle_nums v
LEFT JOIN livery_nums l ON l.id = v.id;

-- Gares SNCF et part des voyageurs du tram qui prennent le train
INSERT INTO rail_stations (id, stop_key, boarding_share, alighting_share) VALUES
  ('87773002', 'garestroch', 0.14, 0.17),
  ('87773002', 'garestrochrepublique', 0.14, 0.17),
  ('87688887', 'garesuddefrance', 0.5, 0.5);

-- Clubs suivis dans TheSportsDB
INSERT INTO clubs (name) VALUES
  ('Montpellier'),
  ('Montpellier Rugby'),
  ('Montpellier Handball'),
  ('Montpellier Volley');

-- Hypothèses de calcul (horodatées, la plus récente <= maintenant s'applique)
INSERT INTO settings (key, valid_from, value, note) VALUES
  -- Contexte (trains, événements, météo)
  ('context.train_weights', '2000-01-01 00:00:00+00', '{"TGV": 3, "OUIGO": 3, "INTERCITES": 2, "Car": 0.3}'::jsonb, 'Poids relatif par type de train (1 pour un TER, sans unité)'),
  ('context.after_train_min', '2000-01-01 00:00:00+00', '[3, 6, 15]'::jsonb, 'Du quai SNCF au quai de tram après un train : début, pic, fin (min)'),
  ('context.before_train_min', '2000-01-01 00:00:00+00', '[50, 30, 12]'::jsonb, 'Montée dans le tram avant le départ d''un train : début, pic, fin (min avant départ)'),
  ('context.before_event_min', '2000-01-01 00:00:00+00', '[110, 50, 10]'::jsonb, 'Arrivée du public avant un événement : début, pic, fin (min avant début)'),
  ('context.after_event_min', '2000-01-01 00:00:00+00', '[0, 15, 50]'::jsonb, 'Retour du public après un événement : début, pic, fin (min après fin)'),
  ('context.stay_min', '2000-01-01 00:00:00+00', '75'::jsonb, 'Durée d''une visite de marché ou de foire (min)'),
  ('context.rain', '2000-01-01 00:00:00+00', '1.05'::jsonb, 'Coefficient de demande par temps de pluie (sans unité)'),
  ('context.heavy_rain', '2000-01-01 00:00:00+00', '1.1'::jsonb, 'Coefficient de demande en cas de forte pluie (sans unité)'),
  ('context.heat', '2000-01-01 00:00:00+00', '0.95'::jsonb, 'Coefficient de demande en cas de forte chaleur (sans unité)'),
  ('context.storm', '2000-01-01 00:00:00+00', '0.9'::jsonb, 'Coefficient de demande en cas de vent violent (sans unité)'),
  ('context.rain_mm', '2000-01-01 00:00:00+00', '0.3'::jsonb, 'Seuil horaire de précipitations pour la pluie (mm)'),
  ('context.heavy_rain_mm', '2000-01-01 00:00:00+00', '4'::jsonb, 'Seuil horaire de précipitations pour la forte pluie (mm)'),
  ('context.heat_c', '2000-01-01 00:00:00+00', '34'::jsonb, 'Seuil de température pour la forte chaleur (°C)'),
  ('context.storm_kmh', '2000-01-01 00:00:00+00', '80'::jsonb, 'Seuil de rafales pour le vent violent (km/h)'),

  -- Événements publics
  ('events.filling', '2000-01-01 00:00:00+00', '0.6'::jsonb, 'Taux de remplissage d''une salle ou d''un stade (part entre 0 et 1)'),
  ('events.tram_share', '2000-01-01 00:00:00+00', '0.42'::jsonb, 'Part du public venant en tram au pied de l''arrêt (part entre 0 et 1)'),
  ('events.tram_reach_m', '2000-01-01 00:00:00+00', '1400'::jsonb, 'Distance caractéristique de recul de la part tram (m)'),
  ('events.max_walk_m', '2000-01-01 00:00:00+00', '2000'::jsonb, 'Distance maximale à pied jusqu''à un arrêt de tram (m)'),
  ('events.near_stop_m', '2000-01-01 00:00:00+00', '150'::jsonb, 'Écart maximal au plus proche arrêt pour partager le public (m)'),
  ('events.visitors_per_stand', '2000-01-01 00:00:00+00', '160'::jsonb, 'Visiteurs par jour et par chalet ou stand (visiteurs/stand)'),
  ('events.weekend', '2000-01-01 00:00:00+00', '1.6'::jsonb, 'Affluence d''un samedi ou dimanche par rapport à la semaine (sans unité)'),
  ('events.opening', '2000-01-01 00:00:00+00', '[10.5, 21.5]'::jsonb, 'Heures d''ouverture et de fermeture d''un marché sans horaire publié (h)'),
  ('events.match_min', '2000-01-01 00:00:00+00', '115'::jsonb, 'Durée estimée d''un match (min)'),
  ('events.max_show_hours', '2000-01-01 00:00:00+00', '5'::jsonb, 'Durée maximale d''un spectacle ayant un pic d''arrivée et de sortie (h)'),
  ('events.min_crowd', '2000-01-01 00:00:00+00', '40'::jsonb, 'Seuil minimal de voyageurs en tram pour retenir un événement (voyageurs)'),

  -- Simulation d'affluence
  ('crowding.passengers_per_meter', '2000-01-01 00:00:00+00', '6.3'::jsonb, 'Capacité nominale d''une rame par mètre, ~4 pers./m² (voyageurs/m)'),
  ('crowding.crush', '2000-01-01 00:00:00+00', '1.25'::jsonb, 'Multiplicateur de surcharge maximale avant refus à quai (sans unité)'),
  ('crowding.default_length_m', '2000-01-01 00:00:00+00', '38'::jsonb, 'Longueur de rame par défaut quand aucune rame de la ligne n''est connue (m)'),
  ('crowding.load_levels', '2000-01-01 00:00:00+00', '[0.35, 0.7]'::jsonb, 'Seuils de charge à bord : faible, moyenne, forte (part de la capacité)'),
  ('crowding.platform_levels', '2000-01-01 00:00:00+00', '[15, 40]'::jsonb, 'Seuils d''attente à quai : faible, moyenne, forte (voyageurs)'),
  ('crowding.busy_platform', '2000-01-01 00:00:00+00', '57'::jsonb, 'Nombre de voyageurs à quai pour un indice de 100 (voyageurs)'),
  ('crowding.max_wait_s', '2000-01-01 00:00:00+00', '1800'::jsonb, 'Durée maximale d''attente avant renoncement des voyageurs (s)'),
  ('crowding.short_turn_share', '2000-01-01 00:00:00+00', '0.5'::jsonb, 'Part des voyageurs qui prennent un tram à terminus partiel ou autre branche (part entre 0 et 1)'),
  ('crowding.first_gap_s', '2000-01-01 00:00:00+00', '480'::jsonb, 'Intervalle supposé avant le premier tram connu à un quai (s)'),
  ('crowding.run_s', '2000-01-01 00:00:00+00', '90'::jsonb, 'Temps de parcours supposé entre deux arrêts sans horaire connu (s)'),

  -- Demande de voyageurs
  ('ridership.study_on_holiday', '2000-01-01 00:00:00+00', '0.15'::jsonb, 'Coefficient des trajets d''études pendant les vacances scolaires (sans unité)'),
  ('ridership.other_on_holiday', '2000-01-01 00:00:00+00', '0.9'::jsonb, 'Coefficient des autres motifs pendant les vacances scolaires (sans unité)'),
  ('ridership.leisure_share', '2000-01-01 00:00:00+00', '0.73'::jsonb, 'Part des loisirs dans le motif « autre », calée sur les achats (part entre 0 et 1)'),
  ('ridership.saturday', '2000-01-01 00:00:00+00', '0.75'::jsonb, 'Coefficient d''affluence du samedi par rapport à la semaine (sans unité)'),
  ('ridership.sunday', '2000-01-01 00:00:00+00', '0.45'::jsonb, 'Coefficient d''affluence du dimanche et des jours fériés (sans unité)');
