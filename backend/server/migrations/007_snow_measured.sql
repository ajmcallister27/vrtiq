-- The snow effect on wait forecasts comes from real rider wait reports.
-- snow_basis is 'measured' when the current snow condition has enough real
-- reports to measure a multiplier, otherwise 'none' and the snow effect is 0.
ALTER TABLE lift_wait_states ADD COLUMN snow_samples INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lift_wait_states ADD COLUMN snow_basis TEXT NOT NULL DEFAULT 'none';
