CREATE TABLE lines (
  id text PRIMARY KEY,
  name text NOT NULL,
  long_name text,
  mode text NOT NULL,
  color text,
  text_color text
);

CREATE TABLE stops (
  id text PRIMARY KEY,
  name text NOT NULL,
  station_id text NOT NULL,
  lat float8 NOT NULL,
  lon float8 NOT NULL
);

CREATE TABLE trips (
  service_day date,
  trip_id text,
  line_id text NOT NULL REFERENCES lines,
  headsign text,
  vehicle_id text,
  first_seen timestamptz,
  canceled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (service_day, trip_id)
);

CREATE TABLE passages (
  service_day date,
  trip_id text,
  stop_id text,
  planned_at timestamptz,
  estimated_at timestamptz,
  skipped boolean NOT NULL DEFAULT false,
  PRIMARY KEY (service_day, trip_id, stop_id)
) PARTITION BY RANGE (service_day);

CREATE INDEX ON passages (stop_id, service_day);

CREATE TABLE positions (
  seen_at timestamptz,
  vehicle_id text,
  trip_id text,
  line_id text,
  lat float8 NOT NULL,
  lon float8 NOT NULL,
  bearing smallint,
  speed real,
  PRIMARY KEY (vehicle_id, seen_at)
) PARTITION BY RANGE (seen_at);

CREATE TABLE alerts (
  id text PRIMARY KEY,
  body text NOT NULL,
  line_ids text[] NOT NULL,
  starts_at timestamptz,
  ends_at timestamptz,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL
);

CREATE TABLE documents (
  name text PRIMARY KEY,
  body bytea NOT NULL,
  last_modified text,
  fetched_at timestamptz NOT NULL
);

CREATE TABLE job_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job text NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  ok boolean,
  error text
);
