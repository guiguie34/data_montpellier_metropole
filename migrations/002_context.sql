CREATE TABLE weather (
  hour timestamptz PRIMARY KEY,
  temperature real,
  precipitation real,
  gusts real
);

CREATE TABLE trains (
  service_day date,
  trip_id text,
  station text,
  arrival timestamptz,
  departure timestamptz,
  weight real NOT NULL,
  canceled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (service_day, trip_id, station)
);

CREATE TABLE venues (
  name text PRIMARY KEY,
  lat float8 NOT NULL,
  lon float8 NOT NULL,
  capacity real,
  aliases text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE events (
  source text,
  title text,
  venue text,
  starts_at timestamptz,
  ends_at timestamptz NOT NULL,
  stops text[] NOT NULL,
  crowd real NOT NULL,
  lasting boolean NOT NULL,
  PRIMARY KEY (source, title, venue, starts_at)
);

CREATE INDEX ON events (starts_at);
