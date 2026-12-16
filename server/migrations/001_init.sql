-- vrtIQ core schema. All timestamps are ISO-8601 UTC strings.
-- Anonymized telemetry tables intentionally have no user, device, IP, or raw GPS columns.

CREATE TABLE resorts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  pass_tier TEXT NOT NULL DEFAULT 'independent' CHECK (pass_tier IN ('independent', 'mid_tier', 'mega_pass')),
  base_elevation_ft INTEGER NOT NULL DEFAULT 0,
  summit_elevation_ft INTEGER NOT NULL DEFAULT 0,
  perimeter_polygon TEXT NOT NULL,
  status_feed_url TEXT,
  status_feed_type TEXT NOT NULL DEFAULT 'manual' CHECK (status_feed_type IN ('manual', 'json_endpoint', 'html_scraper')),
  status_feed_mapping TEXT,
  rfid_api_key_hash TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE lifts (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  lift_type TEXT NOT NULL DEFAULT 'fixed_grip' CHECK (lift_type IN ('high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'hold', 'wind_hold')),
  active_runs_count INTEGER NOT NULL DEFAULT 0,
  total_runs_count INTEGER NOT NULL DEFAULT 0,
  terrain_difficulty TEXT NOT NULL DEFAULT '[]',
  snowboard_friendly INTEGER NOT NULL DEFAULT 1,
  traverse_warning TEXT,
  vertical_feet INTEGER NOT NULL DEFAULT 0,
  ride_time_minutes REAL NOT NULL DEFAULT 5,
  uphill_capacity_per_hour INTEGER NOT NULL DEFAULT 1200,
  adjacent_overflow_lift_ids TEXT NOT NULL DEFAULT '[]',
  queue_entry_geofence TEXT NOT NULL,
  chair_load_geofence TEXT NOT NULL,
  top_unload_geofence TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_lifts_resort ON lifts(resort_id);

CREATE TABLE historical_wait_curves (
  id TEXT PRIMARY KEY,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  day_type TEXT NOT NULL CHECK (day_type IN ('weekday', 'weekend', 'holiday')),
  hour_local INTEGER NOT NULL CHECK (hour_local BETWEEN 0 AND 23),
  baseline_wait_minutes INTEGER NOT NULL DEFAULT 0,
  powder_day_multiplier REAL NOT NULL DEFAULT 1.35,
  UNIQUE (lift_id, day_type, hour_local)
);
CREATE INDEX idx_curves_lift_day ON historical_wait_curves(lift_id, day_type, hour_local);

CREATE TABLE snow_conditions (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  recorded_date TEXT NOT NULL,
  new_snow_24h_inches REAL NOT NULL DEFAULT 0,
  base_depth_inches INTEGER NOT NULL DEFAULT 0,
  surface_condition TEXT NOT NULL DEFAULT 'Packed powder',
  wind_mph INTEGER NOT NULL DEFAULT 0,
  demand_multiplier REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (resort_id, recorded_date)
);
CREATE INDEX idx_snow_resort_date ON snow_conditions(resort_id, recorded_date DESC);

CREATE TABLE anonymized_queue_observations (
  observation_id TEXT PRIMARY KEY,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  observed_at_utc TEXT NOT NULL,
  wait_seconds INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('passive_geofence', 'instructor_seed', 'rfid_scan', 'simulator')),
  is_offline_backfill INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_observations_lift_time ON anonymized_queue_observations(lift_id, observed_at_utc DESC);

CREATE TABLE lift_wait_states (
  lift_id TEXT PRIMARY KEY REFERENCES lifts(id) ON DELETE CASCADE,
  displayed_wait_minutes INTEGER NOT NULL DEFAULT 0,
  predicted_arrival_wait_minutes INTEGER NOT NULL DEFAULT 0,
  data_mode TEXT NOT NULL CHECK (data_mode IN ('live', 'blended', 'predictive_forecast')),
  last_live_reading_at TEXT,
  confidence_score REAL NOT NULL DEFAULT 0.4,
  provenance_label TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE instructor_seed_tokens (
  id TEXT PRIMARY KEY,
  token_code TEXT NOT NULL UNIQUE,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  group_label TEXT NOT NULL,
  activation_count INTEGER NOT NULL DEFAULT 0,
  observations_count INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE sponsored_placements (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('lodge_dining', 'ski_shop', 'rental_tune')),
  headline TEXT NOT NULL,
  offer_details TEXT NOT NULL DEFAULT '',
  cta_text TEXT NOT NULL DEFAULT 'Learn more',
  cta_url TEXT NOT NULL,
  trigger_min_wait_minutes INTEGER NOT NULL DEFAULT 15,
  active_start_hour INTEGER NOT NULL DEFAULT 11 CHECK (active_start_hour BETWEEN 0 AND 23),
  active_end_hour INTEGER NOT NULL DEFAULT 14 CHECK (active_end_hour BETWEEN 0 AND 23),
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_sponsors_resort ON sponsored_placements(resort_id, is_active);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'resort_operator')),
  assigned_resort_id TEXT REFERENCES resorts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- Zero-PII downhill arrival signals. Only lift-level arrival rate and speed are stored.
CREATE TABLE downhill_arrivals (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  arrived_at_utc TEXT NOT NULL,
  velocity_mps REAL NOT NULL DEFAULT 0
);
CREATE INDEX idx_downhill_lift_time ON downhill_arrivals(lift_id, arrived_at_utc DESC);

-- Rolling active route recommendations used by the anti-herding load balancer.
CREATE TABLE routing_recommendations (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  recommended_at_utc TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT 'balanced',
  rider_count INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_routing_lift_time ON routing_recommendations(lift_id, recommended_at_utc DESC);

-- Anonymized ingest audit log: stripped field NAMES only, never values or PII.
CREATE TABLE telemetry_audit_log (
  id TEXT PRIMARY KEY,
  received_at_utc TEXT NOT NULL,
  lift_id TEXT,
  source TEXT,
  accepted INTEGER NOT NULL DEFAULT 0,
  rejection_reason TEXT,
  stripped_fields TEXT NOT NULL DEFAULT '[]',
  is_offline_backfill INTEGER NOT NULL DEFAULT 0,
  wait_seconds INTEGER
);
CREATE INDEX idx_audit_received ON telemetry_audit_log(received_at_utc DESC);
