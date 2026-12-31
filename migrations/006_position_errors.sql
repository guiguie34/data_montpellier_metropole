CREATE TABLE position_errors (
  service_day date NOT NULL,
  line_id text NOT NULL,
  learned boolean NOT NULL,
  points integer NOT NULL,
  sum_abs_m bigint NOT NULL,
  sum_m bigint NOT NULL,
  within_50 integer NOT NULL,
  over_200 integer NOT NULL,
  PRIMARY KEY (service_day, line_id, learned),
  CHECK (line_id <> ''),
  CHECK (points > 0),
  CHECK (sum_abs_m >= 0),
  CHECK (abs(sum_m) <= sum_abs_m),
  CHECK (within_50 >= 0 AND within_50 <= points),
  CHECK (over_200 >= 0 AND over_200 <= points),
  CHECK (within_50 + over_200 <= points)
);
