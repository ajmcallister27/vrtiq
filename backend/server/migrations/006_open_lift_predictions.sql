-- Wait predictions are recorded only while a lift is open. Remove snapshots
-- (and their accuracy checks) for lifts that are closed, on hold, or on wind
-- hold so prediction counts only cover open lifts.
DELETE FROM prediction_evaluations
WHERE prediction_id IN (
  SELECT wp.id
  FROM wait_predictions wp
  JOIN lifts l ON l.id = wp.lift_id
  WHERE l.status != 'open'
);

DELETE FROM wait_predictions
WHERE lift_id IN (SELECT id FROM lifts WHERE status != 'open');
