-- Dernier état de chaque tâche planifiée. `job_runs` garde l'historique, mais pas chaque passage des tâches continues.
CREATE TABLE jobs (
  name text PRIMARY KEY,
  position smallint NOT NULL,
  schedule text NOT NULL,
  max_age_s integer NOT NULL CHECK (max_age_s > 0),
  after text[] NOT NULL DEFAULT '{}',
  spot real[] NOT NULL CHECK (cardinality(spot) = 2),
  next_run timestamptz,
  finished_at timestamptz,
  last_success timestamptz,
  duration_s real,
  ok boolean,
  error text
);

-- state : failed, late (pas de réussite récente), never, upstream (saine, mais une tâche dont elle dépend ne l'est pas), ok.
CREATE VIEW job_health AS
WITH RECURSIVE own AS (
  SELECT jobs.*,
    CASE
      WHEN NOT ok THEN 'failed'
      WHEN last_success IS NULL THEN 'never'
      WHEN last_success < now() - make_interval(secs => max_age_s) THEN 'late'
      ELSE 'ok'
    END AS own_state
  FROM jobs
), upstream (name, source) AS (
  SELECT name, unnest(after) FROM jobs
  UNION
  SELECT upstream.name, unnest(jobs.after) FROM upstream JOIN jobs ON jobs.name = upstream.source
), causes AS (
  SELECT upstream.name, array_agg(own.name ORDER BY own.position) AS names
  FROM upstream JOIN own ON own.name = upstream.source
  WHERE own.own_state IN ('failed', 'late')
  GROUP BY upstream.name
)
SELECT own.name, own.position, own.schedule, own.after, own.spot, own.next_run, own.finished_at, own.last_success,
  own.duration_s, own.error,
  CASE WHEN own.own_state = 'ok' AND causes.names IS NOT NULL THEN 'upstream' ELSE own.own_state END AS state,
  coalesce(causes.names, '{}') AS causes
FROM own LEFT JOIN causes USING (name);
