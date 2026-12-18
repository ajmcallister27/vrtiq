// Shared helpers for lifts with two queue lines (left and right).

export const QUEUE_MODES = ['single', 'dual'];
export const QUEUE_SIDES = ['left', 'right'];
export const QUEUE_SIDE_LABELS = Object.freeze({
  left: 'Left line',
  right: 'Right line',
});
export const QUEUE_SIDE_VIEW = 'skiing_toward_lift';
export const QUEUE_SIDE_HINT = 'Left and right are as you ski toward the bottom of the lift.';
export const QUEUE_SIDE_MIN_ADVANTAGE_MINUTES = 1;

export function normalizeQueueMode(value, fallback = 'single') {
  const mode = String(value || '').trim().toLowerCase();
  return QUEUE_MODES.includes(mode) ? mode : fallback;
}

export function normalizeQueueSide(value) {
  const side = String(value || '').trim().toLowerCase();
  return QUEUE_SIDES.includes(side) ? side : null;
}

export function queueSideLabel(side) {
  return QUEUE_SIDE_LABELS[normalizeQueueSide(side)] || null;
}

export function queueSideHint(side) {
  const normalizedSide = normalizeQueueSide(side);
  if (normalizedSide === 'left') return 'Left as you ski toward the bottom of the lift.';
  if (normalizedSide === 'right') return 'Right as you ski toward the bottom of the lift.';
  return null;
}

export function queueCandidateKey(liftId, side = null) {
  const normalizedSide = normalizeQueueSide(side);
  return normalizedSide ? `${liftId}::${normalizedSide}` : String(liftId);
}

function roundWait(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
}

export function summarizeQueueSideState(computed, side) {
  const normalizedSide = normalizeQueueSide(side);
  if (!normalizedSide || !computed) return null;
  const dataMode = ['live', 'blended', 'predictive_forecast'].includes(computed.data_mode)
    ? computed.data_mode
    : 'predictive_forecast';
  const confidence = Number(computed.confidence_score);
  return {
    side: normalizedSide,
    label: QUEUE_SIDE_LABELS[normalizedSide],
    displayed_wait_minutes: roundWait(computed.displayed_wait_minutes),
    predicted_arrival_wait_minutes: roundWait(computed.predicted_arrival_wait_minutes),
    data_mode: dataMode,
    last_live_reading_at: computed.last_live_reading_at || null,
    confidence_score: Number.isFinite(confidence) ? Number(confidence.toFixed(3)) : 0.4,
    provenance_label: computed.provenance_label || 'Forecasted · Snow & historical trends',
    updated_at: computed.updated_at || null,
    samples: Math.max(0, Math.round(Number(computed.diagnostics?.recent_observation_count) || 0)),
  };
}

/** Parse the queue_sides JSON column into { mode, sides } or null. */
export function parseQueueLines(raw) {
  if (!raw) return null;
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // Stored rows use { mode: 'dual', sides: { left, right } }. Accept a bare
  // { left, right } object too for older or hand-built fixtures.
  const sourceSides = value.sides && typeof value.sides === 'object' && !Array.isArray(value.sides)
    ? value.sides
    : value;
  const sides = {};
  for (const side of QUEUE_SIDES) {
    const source = sourceSides[side];
    if (!source || typeof source !== 'object') continue;
    const dataMode = ['live', 'blended', 'predictive_forecast'].includes(source.data_mode)
      ? source.data_mode
      : 'predictive_forecast';
    const confidence = Number(source.confidence_score);
    sides[side] = {
      side,
      label: QUEUE_SIDE_LABELS[side],
      displayed_wait_minutes: roundWait(source.displayed_wait_minutes),
      predicted_arrival_wait_minutes: roundWait(source.predicted_arrival_wait_minutes),
      data_mode: dataMode,
      last_live_reading_at: source.last_live_reading_at || null,
      confidence_score: Number.isFinite(confidence) ? confidence : 0.4,
      provenance_label: source.provenance_label || 'Forecasted · Snow & historical trends',
      updated_at: source.updated_at || null,
      samples: Math.max(0, Math.round(Number(source.samples) || 0)),
    };
  }
  if (!sides.left || !sides.right) return null;
  return { mode: 'dual', sides };
}

export function serializeQueueLines(lift, stateRow = null) {
  const mode = normalizeQueueMode(lift?.queue_mode);
  if (mode !== 'dual') return { mode: 'single', sides: null };
  const parsed = parseQueueLines(stateRow?.queue_sides);
  if (parsed) return { ...parsed, side_view: QUEUE_SIDE_VIEW, side_hint: QUEUE_SIDE_HINT };
  // Be safe for a newly enabled or legacy state row: show the lift-level
  // forecast on both lines until the next recalculation stores side data.
  if (stateRow) {
    const fallback = summarizeQueueSideState({
      displayed_wait_minutes: stateRow.displayed_wait_minutes,
      predicted_arrival_wait_minutes: stateRow.predicted_arrival_wait_minutes,
      data_mode: stateRow.data_mode,
      last_live_reading_at: stateRow.last_live_reading_at,
      confidence_score: stateRow.confidence_score,
      provenance_label: stateRow.provenance_label,
      updated_at: stateRow.updated_at,
      diagnostics: { recent_observation_count: 0 },
    }, 'left');
    if (fallback) {
      return {
        mode: 'dual',
        side_view: QUEUE_SIDE_VIEW,
        side_hint: QUEUE_SIDE_HINT,
        sides: {
          left: fallback,
          right: { ...fallback, side: 'right', label: QUEUE_SIDE_LABELS.right },
        },
      };
    }
  }
  return { mode: 'dual', sides: null };
}
