// Helpers for lifts with two queue lines (left and right). Used by the board,
// At a glance, offline routing, and voice cues.

export const QUEUE_SIDE_LABELS = Object.freeze({
  left: 'Left line',
  right: 'Right line',
});
export const QUEUE_SIDE_VIEW = 'skiing_toward_lift';
export const QUEUE_SIDE_HINT = 'Left and right are as you ski toward the bottom of the lift.';

export function queueSideLabel(side) {
  return QUEUE_SIDE_LABELS[side] || null;
}

export function queueSideName(side) {
  return side === 'left' ? 'left line' : side === 'right' ? 'right line' : '';
}

/** Short hint for the named side, always from the view skiing toward the bottom of the lift. */
export function queueSideHint(side) {
  if (side === 'left') return 'Left as you ski toward the bottom of the lift.';
  if (side === 'right') return 'Right as you ski toward the bottom of the lift.';
  return QUEUE_SIDE_HINT;
}

/** Full instruction used in voice cues and notifications. */
export function queueSideCue(side, label = null) {
  const sideName = side === 'left' || side === 'right' ? side : '';
  const lineLabel = String(label || QUEUE_SIDE_LABELS[sideName] || 'line').toLowerCase();
  return sideName
    ? `Use the ${lineLabel}, on your ${sideName} as you ski toward the bottom of the lift.`
    : `Use the ${lineLabel} as you ski toward the bottom of the lift.`;
}

function asWait(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
}

/** Return normalized side states for a dual-line lift, or [] for a single line. */
export function getQueueSideEntries(lift) {
  if (lift?.queue?.mode !== 'dual' || !lift.queue.sides) return [];
  const sides = lift.queue.sides;
  const entries = [];
  for (const side of ['left', 'right']) {
    const state = sides[side];
    if (!state) continue;
    entries.push({
      side,
      label: state.label || QUEUE_SIDE_LABELS[side],
      displayed_wait_minutes: asWait(state.displayed_wait_minutes),
      predicted_wait_minutes: asWait(state.predicted_arrival_wait_minutes),
      data_mode: state.data_mode || 'predictive_forecast',
      samples: Math.max(0, Math.round(Number(state.samples) || 0)),
      confidence_score: Number(state.confidence_score) || 0,
    });
  }
  return entries;
}

/** Faster side by predicted arrival wait. Returns null when the two sides tie. */
export function pickFasterQueueSide(lift) {
  const entries = getQueueSideEntries(lift);
  if (entries.length < 2) return null;
  const sorted = [...entries].sort((a, b) => (
    a.predicted_wait_minutes - b.predicted_wait_minutes
    || (a.side === 'left' ? -1 : 1)
  ));
  if (sorted[0].predicted_wait_minutes === sorted[1].predicted_wait_minutes) return null;
  return sorted[0];
}

/** Fields added to an offline recommendation's primary lift. */
export function queueChoiceFields(lift) {
  const entries = getQueueSideEntries(lift);
  if (lift?.queue?.mode !== 'dual' || entries.length < 2) return {};
  const faster = pickFasterQueueSide(lift);
  return {
    queue_mode: 'dual',
    queue_side: faster?.side || null,
    queue_side_label: faster?.label || null,
    queue_side_wait_minutes: faster ? faster.predicted_wait_minutes : null,
    queue_side_view: faster ? QUEUE_SIDE_VIEW : null,
    queue_side_hint: faster ? queueSideHint(faster.side) : null,
    queue_lines: {
      mode: 'dual',
      side_view: QUEUE_SIDE_VIEW,
      side_hint: QUEUE_SIDE_HINT,
      sides: Object.fromEntries(entries.map((entry) => [entry.side, {
        side: entry.side,
        label: entry.label,
        displayed_wait_minutes: entry.displayed_wait_minutes,
        predicted_arrival_wait_minutes: entry.predicted_wait_minutes,
        data_mode: entry.data_mode,
        confidence_score: entry.confidence_score,
        samples: entry.samples,
        is_recommended: faster?.side === entry.side,
      }])),
    },
  };
}
