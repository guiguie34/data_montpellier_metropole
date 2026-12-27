-- Longueur et livrée des bustrams MAN Lion's City 12 E (nos 701 à 712)
UPDATE vehicle_models
SET length = 12.2::real
WHERE maker = 'MAN'
  AND name = 'Lion''s City 12 E'
  AND length IS NULL;

UPDATE vehicles
SET livery = 'ribbons'
WHERE id IN (SELECT generate_series(701, 712)::text)
  AND livery IS NULL;

-- Longueur par défaut d'un bustram non encore identifié
INSERT INTO settings (key, valid_from, value, note)
VALUES (
  'crowding.default_bustram_length_m',
  '2000-01-01 00:00:00+00',
  '12.2'::jsonb,
  'Longueur de bustram par défaut quand aucun bus de la ligne n''est connu (m)'
)
ON CONFLICT (key, valid_from) DO NOTHING;
