-- Runs added or edited by staff. Manual runs stay in place when the resort
-- website sync runs. served_lift_ids links a run to app lifts at the resort.

ALTER TABLE resort_runs ADD COLUMN source TEXT NOT NULL DEFAULT 'reportpal'
  CHECK (source IN ('reportpal', 'manual'));
ALTER TABLE resort_runs ADD COLUMN served_lift_ids TEXT NOT NULL DEFAULT '[]';
