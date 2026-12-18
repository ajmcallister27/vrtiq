// Pick the run to ski from one lift to the next for voice cues and alerts.
// Shared runs (both lifts serve the run) are best. Within them, pick an open
// run that matches the rider's terrain goal: green, blue, black, double black,
// or terrain park. Other goals prefer open, easier runs.

export const GOAL_RUN_DIFFICULTY = Object.freeze({
  green_runs: 'green',
  blue_runs: 'blue',
  black_runs: 'black',
  double_black_runs: 'double_black',
  terrain_park: 'terrain_park',
});

const EASE_ORDER = {
  green: 0,
  blue: 1,
  black: 2,
  double_black: 3,
  terrain_park: 4,
  gate: 5,
};

function normalizeRunName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function runsOf(lift) {
  return Array.isArray(lift?.runs_served) ? lift.runs_served.filter((run) => run && run.name) : [];
}

function runScore(run, goal, shared) {
  let score = 0;
  if (run.status === 'open') score += 100;
  const preferred = GOAL_RUN_DIFFICULTY[goal] || null;
  if (preferred) {
    if (run.difficulty === preferred) score += 40;
  } else {
    const ease = EASE_ORDER[run.difficulty];
    if (Number.isFinite(ease)) score += Math.max(0, 8 - ease);
  }
  if (shared) score += 5;
  return score;
}

/**
 * Choose one run from the lift just ridden to the next lift.
 * Pool order: runs served by both lifts, otherwise runs served by the lift
 * just ridden. Returns null when there is no run data.
 */
export function pickRunForLeg({ fromLift = null, toLift = null, goal = 'balanced' } = {}) {
  const fromRuns = runsOf(fromLift);
  if (fromRuns.length === 0) return null;
  const toNames = new Set(runsOf(toLift).map((run) => normalizeRunName(run.name)));
  const shared = fromRuns.filter((run) => toNames.has(normalizeRunName(run.name)));
  const pool = shared.length > 0 ? shared : fromRuns;
  const isShared = shared.length > 0;
  const ranked = [...pool].sort((a, b) => runScore(b, goal, isShared) - runScore(a, goal, isShared));
  const picked = ranked[0];
  return {
    run_id: picked.id || null,
    run_name: picked.name,
    difficulty: picked.difficulty || null,
    difficulty_label: picked.difficulty_label || null,
    status: picked.status || null,
  };
}

/** Map lift id to its board lift (with runs_served) from board resorts. */
export function buildLiftsById(resorts = []) {
  const map = new Map();
  for (const resort of resorts || []) {
    for (const lift of resort?.lifts || []) {
      if (lift?.id) map.set(lift.id, lift);
    }
  }
  return map;
}

/**
 * Build the run picks for one recommendation. Each entry names the run and the
 * lift it leads to: one leg for a direct pick, two legs when a bridge lift
 * comes first. Returns an empty array when no run names are known.
 */
export function runsToTakeForRecommendation({ primary, fromLiftId = null, liftsById = new Map(), goal = 'balanced' } = {}) {
  if (!primary || !fromLiftId) return [];
  const fromLift = liftsById.get(fromLiftId) || null;
  const legs = [];
  if (primary.via_lift_id) {
    legs.push({
      from: fromLift,
      to: liftsById.get(primary.via_lift_id) || { name: primary.via_lift_name, id: primary.via_lift_id },
      to_lift_id: primary.via_lift_id,
      to_lift_name: primary.via_lift_name || primary.via_lift_id,
    });
    legs.push({
      from: liftsById.get(primary.via_lift_id) || null,
      to: liftsById.get(primary.lift_id) || { name: primary.lift_name, id: primary.lift_id },
      to_lift_id: primary.lift_id,
      to_lift_name: primary.lift_name,
    });
  } else {
    legs.push({
      from: fromLift,
      to: liftsById.get(primary.lift_id) || { name: primary.lift_name, id: primary.lift_id },
      to_lift_id: primary.lift_id,
      to_lift_name: primary.lift_name,
    });
  }
  const picks = [];
  for (const leg of legs) {
    const run = pickRunForLeg({ fromLift: leg.from, toLift: leg.to, goal });
    if (run) picks.push({ ...run, to_lift_id: leg.to_lift_id, to_lift_name: leg.to_lift_name });
  }
  return picks;
}
