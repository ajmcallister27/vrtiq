-- Two queue lines (left and right) for lifts that load from both sides.
-- Observations can carry the measured side, and routing records the side it picked.
ALTER TABLE lifts ADD COLUMN queue_mode TEXT NOT NULL DEFAULT 'single'
  CHECK (queue_mode IN ('single', 'dual'));
ALTER TABLE anonymized_queue_observations ADD COLUMN queue_side TEXT
  CHECK (queue_side IS NULL OR queue_side IN ('left', 'right'));
CREATE INDEX idx_observations_lift_side_time
  ON anonymized_queue_observations(lift_id, queue_side, observed_at_utc DESC);
ALTER TABLE routing_recommendations ADD COLUMN queue_side TEXT
  CHECK (queue_side IS NULL OR queue_side IN ('left', 'right'));
ALTER TABLE lift_wait_states ADD COLUMN queue_sides TEXT NOT NULL DEFAULT '{}';
