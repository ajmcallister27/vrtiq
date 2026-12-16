-- Live snow reports from a weather API feed the lift predictions.
ALTER TABLE snow_conditions ADD COLUMN source TEXT NOT NULL DEFAULT 'seed';
ALTER TABLE snow_conditions ADD COLUMN weather_code INTEGER;
ALTER TABLE snow_conditions ADD COLUMN temperature_f REAL;
ALTER TABLE snow_conditions ADD COLUMN forecast_json TEXT;
ALTER TABLE snow_conditions ADD COLUMN fetched_at TEXT;

ALTER TABLE lift_wait_states ADD COLUMN forecast_wait_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lift_wait_states ADD COLUMN forecast_without_snow_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lift_wait_states ADD COLUMN snow_impact_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lift_wait_states ADD COLUMN snow_multiplier REAL NOT NULL DEFAULT 1;
