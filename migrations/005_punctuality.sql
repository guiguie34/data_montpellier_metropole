CREATE TABLE typical_delays (
  station text NOT NULL,
  line_id text NOT NULL,
  next_station text NOT NULL,
  terminus text,
  day_type text NOT NULL,
  planned_minute smallint NOT NULL,
  delays integer[] NOT NULL,
  observed_on date[] NOT NULL,
  typical integer,
  early integer,
  late integer,
  days smallint NOT NULL,
  PRIMARY KEY (station, line_id, next_station, day_type, planned_minute),
  CHECK (day_type IN (
    'week', 'week_break', 'week_summer',
    'saturday', 'saturday_break', 'saturday_summer',
    'sunday', 'sunday_break', 'sunday_summer',
    'holiday'
  )),
  CHECK (planned_minute >= 0 AND planned_minute < 2880),
  CHECK (cardinality(delays) = cardinality(observed_on)),
  CHECK (days = cardinality(delays) AND days > 0),
  CHECK (
    (days < 3 AND typical IS NULL AND early IS NULL AND late IS NULL)
    OR (days >= 3 AND typical IS NOT NULL AND early IS NOT NULL AND late IS NOT NULL)
  )
);

CREATE INDEX typical_delays_day_type_idx ON typical_delays (day_type);

CREATE TABLE excluded_days (
  day date PRIMARY KEY,
  reason text NOT NULL
);
