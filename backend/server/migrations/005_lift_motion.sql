-- Phone motion reports decide if a lift is moving, stopped, or open, and the
-- old demo analytics rows are removed so real-world testing starts clean.

-- Remove all demo crowd and analytics rows (seeded demo data and old startup
-- demo observations). Real use rebuilds these tables from live activity.
DELETE FROM prediction_evaluations;
DELETE FROM wait_predictions;
DELETE FROM anonymized_queue_observations;
DELETE FROM downhill_arrivals;
DELETE FROM app_presence;

-- Derived motion report on each anonymous daily presence row. Raw pressure or
-- altitude readings stay on the phone; the server stores only moving/stopped.
ALTER TABLE app_presence ADD COLUMN motion_state TEXT;
ALTER TABLE app_presence ADD COLUMN motion_source TEXT;
ALTER TABLE app_presence ADD COLUMN motion_at TEXT;
ALTER TABLE app_presence ADD COLUMN motion_seconds INTEGER;

-- declared_status is the status set by an operator. status is the status shown
-- on the board: recent phone motion can change it (moving = open, stopped = on
-- hold or closed) without changing the operator setting.
ALTER TABLE lifts ADD COLUMN declared_status TEXT NOT NULL DEFAULT 'open';
ALTER TABLE lifts ADD COLUMN declared_at TEXT;
ALTER TABLE lifts ADD COLUMN motion_state TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE lifts ADD COLUMN motion_source TEXT;
ALTER TABLE lifts ADD COLUMN motion_reported_at TEXT;
ALTER TABLE lifts ADD COLUMN last_moving_at TEXT;
ALTER TABLE lifts ADD COLUMN stopped_since TEXT;
ALTER TABLE lifts ADD COLUMN auto_status_at TEXT;
ALTER TABLE lifts ADD COLUMN status_reason TEXT;

UPDATE lifts
SET declared_status = status,
    declared_at = updated_at,
    status_reason = 'declared';
