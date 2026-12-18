-- Left and right queue sides now match the view of a rider skiing down
-- toward the bottom of the lift (facing downhill). Swap saved sides from the
-- old walking-toward-the-lift view so existing waits, active rider counts,
-- and side states stay with the same physical queue line.

UPDATE anonymized_queue_observations
SET queue_side = CASE queue_side WHEN 'left' THEN 'right' WHEN 'right' THEN 'left' END
WHERE queue_side IN ('left', 'right');

UPDATE routing_recommendations
SET queue_side = CASE queue_side WHEN 'left' THEN 'right' WHEN 'right' THEN 'left' END
WHERE queue_side IN ('left', 'right');

UPDATE lift_wait_states
SET queue_sides = json_set(
  queue_sides,
  '$.sides',
  json_object(
    'left', json_set(json_extract(queue_sides, '$.sides.right'), '$.side', 'left', '$.label', 'Left line'),
    'right', json_set(json_extract(queue_sides, '$.sides.left'), '$.side', 'right', '$.label', 'Right line')
  )
)
WHERE json_valid(queue_sides)
  AND json_type(queue_sides, '$.sides.left') = 'object'
  AND json_type(queue_sides, '$.sides.right') = 'object';
