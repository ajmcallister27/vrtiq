-- Resort website lifts, Magic Carpet lift type, and runs served by each lift.
-- SQLite cannot change a CHECK constraint in place, so the lifts table is
-- rebuilt with the same columns plus 'magic_carpet' in the allowed types.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE lifts_new (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  lift_type TEXT NOT NULL DEFAULT 'fixed_grip'
    CHECK (lift_type IN ('high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface', 'magic_carpet')),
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
  updated_at TEXT NOT NULL,
  declared_status TEXT NOT NULL DEFAULT 'open',
  declared_at TEXT,
  motion_state TEXT NOT NULL DEFAULT 'unknown',
  motion_source TEXT,
  motion_reported_at TEXT,
  last_moving_at TEXT,
  stopped_since TEXT,
  auto_status_at TEXT,
  status_reason TEXT,
  next_lift_mode TEXT NOT NULL DEFAULT 'auto',
  queue_mode TEXT NOT NULL DEFAULT 'single' CHECK (queue_mode IN ('single', 'dual'))
);

INSERT INTO lifts_new (
  id, resort_id, name, lift_type, status, active_runs_count, total_runs_count,
  terrain_difficulty, snowboard_friendly, traverse_warning, vertical_feet,
  ride_time_minutes, uphill_capacity_per_hour, adjacent_overflow_lift_ids,
  queue_entry_geofence, chair_load_geofence, top_unload_geofence,
  created_at, updated_at, declared_status, declared_at, motion_state,
  motion_source, motion_reported_at, last_moving_at, stopped_since,
  auto_status_at, status_reason, next_lift_mode, queue_mode
)
SELECT
  id, resort_id, name, lift_type, status, active_runs_count, total_runs_count,
  terrain_difficulty, snowboard_friendly, traverse_warning, vertical_feet,
  ride_time_minutes, uphill_capacity_per_hour, adjacent_overflow_lift_ids,
  queue_entry_geofence, chair_load_geofence, top_unload_geofence,
  created_at, updated_at, declared_status, declared_at, motion_state,
  motion_source, motion_reported_at, last_moving_at, stopped_since,
  auto_status_at, status_reason, next_lift_mode, queue_mode
FROM lifts;

DROP TABLE lifts;
ALTER TABLE lifts_new RENAME TO lifts;
CREATE INDEX idx_lifts_resort ON lifts(resort_id);

-- Lifts scraped from the resort website. lift_id links a scraped lift to the
-- app lift used for wait timing, routing, and admin edits.
CREATE TABLE resort_lifts (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  lift_key TEXT NOT NULL,
  lift_id TEXT REFERENCES lifts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  lift_type TEXT NOT NULL DEFAULT 'fixed_grip',
  status TEXT NOT NULL DEFAULT 'unknown',
  capacity INTEGER,
  lift_icon TEXT,
  features TEXT NOT NULL DEFAULT '[]',
  comment TEXT,
  area_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source_updated_at TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  UNIQUE (resort_id, lift_key)
);
CREATE INDEX idx_resort_lifts_resort ON resort_lifts(resort_id, sort_order, name);
CREATE INDEX idx_resort_lifts_lift ON resort_lifts(lift_id);

-- Which scraped lifts serve each run. Keys match resort_lifts.lift_key.
ALTER TABLE resort_runs ADD COLUMN served_lift_keys TEXT NOT NULL DEFAULT '[]';
