-- Admin analytics: anonymous app presence, prediction history, and accuracy checks.

-- One row per anonymous visitor per local day. visitor_hash is a daily rotating
-- HMAC of a random client key; the raw key is never stored.
CREATE TABLE app_presence (
  visitor_hash TEXT PRIMARY KEY,
  activity_date TEXT NOT NULL,
  resort_id TEXT REFERENCES resorts(id) ON DELETE SET NULL,
  lift_id TEXT REFERENCES lifts(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'browsing' CHECK (state IN ('browsing', 'in_resort', 'in_queue', 'riding', 'skiing')),
  queue_entered_at TEXT,
  loaded_at TEXT,
  wait_seconds INTEGER,
  mode TEXT NOT NULL DEFAULT 'browser' CHECK (mode IN ('location', 'fallback', 'browser')),
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_app_presence_resort_date ON app_presence(resort_id, activity_date);
CREATE INDEX idx_app_presence_lift ON app_presence(lift_id, updated_at DESC);
CREATE INDEX idx_app_presence_updated ON app_presence(updated_at DESC);

-- Each row is one wait prediction produced for a lift.
CREATE TABLE wait_predictions (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  predicted_at_utc TEXT NOT NULL,
  displayed_wait_minutes INTEGER NOT NULL,
  forecast_wait_minutes INTEGER NOT NULL,
  predicted_arrival_wait_minutes INTEGER NOT NULL,
  data_mode TEXT NOT NULL CHECK (data_mode IN ('live', 'blended', 'predictive_forecast')),
  confidence_score REAL NOT NULL DEFAULT 0.4,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_wait_predictions_lift_time ON wait_predictions(lift_id, predicted_at_utc DESC);
CREATE INDEX idx_wait_predictions_resort_time ON wait_predictions(resort_id, predicted_at_utc DESC);

-- A measured wait that is checked against the prediction issued before it.
CREATE TABLE prediction_evaluations (
  id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL REFERENCES wait_predictions(id) ON DELETE CASCADE,
  observation_id TEXT UNIQUE REFERENCES anonymized_queue_observations(observation_id) ON DELETE SET NULL,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  predicted_at_utc TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL,
  predicted_wait_minutes INTEGER NOT NULL,
  actual_wait_minutes REAL NOT NULL,
  error_minutes REAL NOT NULL,
  abs_error_minutes REAL NOT NULL,
  within_3_min INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_prediction_evals_resort_time ON prediction_evaluations(resort_id, observed_at_utc DESC);
CREATE INDEX idx_prediction_evals_lift_time ON prediction_evaluations(lift_id, observed_at_utc DESC);
