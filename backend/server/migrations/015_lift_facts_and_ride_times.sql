-- Correct published lift facts and store anonymous ride durations measured
-- when a rider's presence moves from riding to skiing.

CREATE TABLE lift_ride_observations (
  id TEXT PRIMARY KEY,
  lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  ride_seconds INTEGER NOT NULL CHECK (ride_seconds >= 20 AND ride_seconds <= 3600),
  loaded_at_utc TEXT NOT NULL,
  recorded_at_utc TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_lift_ride_observations_lift_time ON lift_ride_observations(lift_id, recorded_at_utc DESC);
CREATE INDEX idx_lift_ride_observations_resort_time ON lift_ride_observations(resort_id, recorded_at_utc DESC);

-- Alpental
UPDATE lifts SET lift_type = 'magic_carpet', vertical_feet = 33, ride_time_minutes = 1.0,
  uphill_capacity_per_hour = 600, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'alpental-magic' OR name = 'Alpental Magic';

UPDATE lifts SET lift_type = 'high_speed_quad', vertical_feet = 1260, ride_time_minutes = 4.7,
  uphill_capacity_per_hour = 2400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'armstrong-express' OR name = 'Armstrong Express';

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 1100, ride_time_minutes = 6.0,
  uphill_capacity_per_hour = 1395, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'chair-2' OR name IN ('Chair 2 (Edelweiss)', 'Edelweiss', 'Edelweiss Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 1345, ride_time_minutes = 7.8,
  uphill_capacity_per_hour = 1356, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'international' OR name IN ('International', 'Internationale', 'Internationale Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 590, ride_time_minutes = 4.5,
  uphill_capacity_per_hour = 1800, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'sessel' OR name IN ('Sessel', 'Sessel Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 212, ride_time_minutes = 1.8,
  uphill_capacity_per_hour = 1200, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'st-bernard' OR name IN ('St. Bernard', 'St. Bernard Chair');

-- Summit West
UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 575, ride_time_minutes = 8.3,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'dodge-ridge' OR name IN ('Dodge Ridge', 'Dodge Ridge Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 287, ride_time_minutes = 3.5,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'julies' OR name IN ('Julie''s', 'Julie''s Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 230, ride_time_minutes = 4.2,
  uphill_capacity_per_hour = 2000, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'little-thunder' OR name IN ('Little Thunder', 'Little Thunder Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 695, ride_time_minutes = 7.7,
  uphill_capacity_per_hour = 2400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'pacific-crest' OR name IN ('Pacific Crest', 'Pacific Crest Chair');

UPDATE lifts SET lift_type = 'magic_carpet', vertical_feet = 23, ride_time_minutes = 1.0,
  uphill_capacity_per_hour = 600, snowboard_friendly = 1, traverse_warning = NULL
WHERE name = 'West Lower Carpet';

UPDATE lifts SET lift_type = 'magic_carpet', vertical_feet = 16, ride_time_minutes = 1.0,
  uphill_capacity_per_hour = 600, snowboard_friendly = 1, traverse_warning = NULL
WHERE name = 'West Middle Carpet';

UPDATE lifts SET lift_type = 'magic_carpet', vertical_feet = 16, ride_time_minutes = 1.0,
  uphill_capacity_per_hour = 600, snowboard_friendly = 1, traverse_warning = NULL
WHERE name = 'West Upper Carpet';

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 660, ride_time_minutes = 5.3,
  uphill_capacity_per_hour = 1943, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'wildside' OR name IN ('Wildside', 'Wildside Chair');

-- Summit Central
UPDATE lifts SET lift_type = 'high_speed_quad', vertical_feet = 945, ride_time_minutes = 4.3,
  uphill_capacity_per_hour = 2400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'central-express' OR name = 'Central Express';

UPDATE lifts SET lift_type = 'magic_carpet', vertical_feet = 13, ride_time_minutes = 1.0,
  uphill_capacity_per_hour = 600, snowboard_friendly = 1, traverse_warning = NULL
WHERE name = 'Central Carpet';

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 324, ride_time_minutes = 3.7,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Easy Street', 'Easy Street Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 350, ride_time_minutes = 4.2,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Gallery', 'Gallery Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 260, ride_time_minutes = 3.2,
  uphill_capacity_per_hour = 2370, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Holiday', 'Holiday Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 260, ride_time_minutes = 3.7,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Reggie''s', 'Reggie''s Chair');

UPDATE lifts SET lift_type = 'high_speed_quad', vertical_feet = 1041, ride_time_minutes = 4.3,
  uphill_capacity_per_hour = 2400, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'silver-fir' OR name IN ('Silver Fir', 'Silver Fir Express');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 693, ride_time_minutes = 4.9,
  uphill_capacity_per_hour = 1800, snowboard_friendly = 1, traverse_warning = NULL
WHERE id = 'triple-60' OR name IN ('Triple 60', 'Triple 60 Chair');

-- Summit East
UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 1089, ride_time_minutes = 7.3,
  uphill_capacity_per_hour = 1400, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('East Peak', 'East Peak Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 545, ride_time_minutes = 3.8,
  uphill_capacity_per_hour = 1800, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Hidden Valley', 'Hidden Valley Chair');

UPDATE lifts SET lift_type = 'fixed_grip', vertical_feet = 780, ride_time_minutes = 6.7,
  uphill_capacity_per_hour = 2000, snowboard_friendly = 1, traverse_warning = NULL
WHERE name IN ('Rampart', 'Rampart Chair');
