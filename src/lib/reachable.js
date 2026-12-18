// Pure helpers for next-lift reachability. Used by the offline fallback so a
// rider is never sent to a lift they cannot reach from the lift they just rode.

import { getQueueSideEntries, queueChoiceFields } from './queue.js';

export function resolveReachableLiftIds(zones, fromLiftId) {
  const lifts = Array.isArray(zones?.lifts) ? zones.lifts : [];
  const connections = Array.isArray(zones?.connections) ? zones.connections : [];
  const from = lifts.find((lift) => lift.id === fromLiftId);
  if (!from) return [];
  const ids = new Set();
  const mode = from.next_lift_mode || 'auto';
  if (mode === 'auto') {
    for (const lift of lifts) {
      if (lift.resort_id === from.resort_id) ids.add(lift.id);
    }
  }
  for (const connection of connections) {
    if (connection.from_lift_id === from.id && connection.status === 'open') {
      ids.add(connection.to_lift_id);
    }
  }
  return [...ids];
}

function boardIndex(board) {
  const map = new Map();
  for (const resort of board?.resorts || []) {
    for (const lift of resort.lifts || []) {
      map.set(lift.id, { lift, resort });
    }
  }
  return map;
}

function waitOf(lift) {
  const sideEntries = getQueueSideEntries(lift);
  if (sideEntries.length >= 2) {
    return Math.min(...sideEntries.map((entry) => entry.predicted_wait_minutes));
  }
  const state = lift?.state || {};
  const predicted = Number(state.predicted_arrival_wait_minutes);
  if (Number.isFinite(predicted)) return predicted;
  const displayed = Number(state.displayed_wait_minutes);
  return Number.isFinite(displayed) ? displayed : 99;
}

const GOAL_TERRAIN = {
  green_runs: 'green',
  blue_runs: 'blue',
  black_runs: 'black',
  double_black_runs: 'double_black',
  terrain_park: 'terrain_park',
};

const TERRAIN_GOAL_LABELS = {
  green_runs: 'green-terrain',
  blue_runs: 'blue-terrain',
  black_runs: 'black-terrain',
  double_black_runs: 'double-black-terrain',
  terrain_park: 'terrain-park',
};

function goalCandidates(candidates, goal) {
  if (goal === 'shortest_lines') {
    const fast = candidates.filter((item) => waitOf(item.lift) < 5);
    return fast.length > 0 ? fast : [];
  }
  const terrain = GOAL_TERRAIN[goal];
  if (terrain) {
    return candidates.filter((item) => Array.isArray(item.lift.terrain_difficulty) && item.lift.terrain_difficulty.includes(terrain));
  }
  return candidates;
}

function sortForGoal(candidates, goal) {
  return [...candidates].sort((a, b) => {
    if (goal === 'most_vert') {
      const vert = (Number(b.lift.vertical_feet) || 0) - (Number(a.lift.vertical_feet) || 0);
      if (vert !== 0) return vert;
    }
    return waitOf(a.lift) - waitOf(b.lift);
  });
}

export function pickBestOfflineLift({ zones = null, board = null, fromLiftId = null, resortId = null, goal = 'balanced' } = {}) {
  const index = boardIndex(board);
  const all = [...index.values()];
  const fromLift = fromLiftId ? (zones?.lifts || []).find((lift) => lift.id === fromLiftId) : null;
  const sourceResortId = fromLiftId ? fromLift?.resort_id : resortId;
  let allowedIds;
  if (fromLiftId) {
    allowedIds = new Set(resolveReachableLiftIds(zones, fromLiftId));
  } else {
    allowedIds = new Set(all.filter(({ resort }) => resort.id === sourceResortId).map(({ lift }) => lift.id));
  }
  const reachable = all.filter(({ lift }) => allowedIds.has(lift.id));
  const open = reachable.filter(({ lift }) => lift.status === 'open');
  const qualifying = goalCandidates(open, goal);
  let best = sortForGoal(qualifying, goal)[0] || null;
  let bridge = null;

  // If the best lift at this resort by the current goal is not accessible
  // directly, use one open accessible lift that can reach it. Ride the bridge
  // first; the final goal stays the best lift.
  if (fromLift && sourceResortId) {
    const sourceItems = all.filter(({ resort }) => resort.id === sourceResortId);
    const combined = new Map();
    for (const item of [...sourceItems, ...reachable]) combined.set(item.lift.id, item);
    const resortTop = sortForGoal(goalCandidates([...combined.values()].filter(({ lift }) => lift.status === 'open'), goal), goal)[0] || null;
    if (resortTop && !allowedIds.has(resortTop.lift.id)) {
      const bridges = [...open]
        .filter(({ lift }) => lift.id !== resortTop.lift.id)
        .sort((a, b) => waitOf(a.lift) - waitOf(b.lift) || String(a.lift.id).localeCompare(String(b.lift.id)));
      for (const candidate of bridges) {
        if (resolveReachableLiftIds(zones, candidate.lift.id).includes(resortTop.lift.id)) {
          bridge = candidate;
          best = resortTop;
          break;
        }
      }
    }
  }

  const primary = best ? {
    lift_id: best.lift.id,
    lift_name: best.lift.name,
    resort_id: best.resort.id,
    resort_name: best.resort.name,
    predicted_arrival_wait_minutes: waitOf(best.lift),
    displayed_wait_minutes: Number(best.lift.state?.displayed_wait_minutes) || 0,
    vertical_feet: best.lift.vertical_feet,
    ...queueChoiceFields(best.lift),
    ...(bridge ? {
      via_lift_id: bridge.lift.id,
      via_lift_name: bridge.lift.name,
      final_goal: true,
      route: [
        { lift_id: bridge.lift.id, lift_name: bridge.lift.name, role: 'first_lift' },
        { lift_id: best.lift.id, lift_name: best.lift.name, role: 'final_goal' },
      ],
    } : {}),
    reason: bridge
      ? `Not directly accessible from ${fromLift.name}; ride ${bridge.lift.name} first. Offline pick from your saved board.`
      : 'Offline pick from your saved board',
    offline: true,
  } : null;
  let message = primary ? `Recommended ${primary.lift_name}: ${primary.predicted_arrival_wait_minutes} min projected wait.` : 'No open lifts are available right now.';
  if (primary?.queue_side_label) {
    const sideName = primary.queue_side === 'left' || primary.queue_side === 'right' ? primary.queue_side : '';
    const sideHint = sideName ? ` (${sideName} as you ski toward the bottom of the lift)` : ' (as you ski toward the bottom of the lift)';
    message = `Recommended ${primary.lift_name}: use the ${primary.queue_side_label.toLowerCase()}${sideHint} — ${primary.predicted_arrival_wait_minutes} min projected wait.`;
  }
  if (!primary) {
    const terrainLabel = TERRAIN_GOAL_LABELS[goal] || null;
    if (fromLift) {
      message = goal === 'shortest_lines'
        ? `No open lift you can reach from ${fromLift.name} has a wait under 5 minutes right now.`
        : terrainLabel
          ? `No open ${terrainLabel} lift you can reach from ${fromLift.name} is available right now.`
          : `No open lift you can reach from ${fromLift.name} is available right now.`;
    } else if (goal === 'shortest_lines') {
      message = 'No open lift has a projected wait under 5 minutes right now. Try Balanced.';
    } else if (terrainLabel) {
      message = `No open ${terrainLabel} lift is available right now.`;
    }
  } else if (bridge) {
    message = `Take ${bridge.lift.name} first, then go to ${primary.lift_name}. Your final goal is ${primary.lift_name}: ${primary.predicted_arrival_wait_minutes} min projected wait.`;
  }
  return {
    resort_id: sourceResortId,
    from_lift: fromLift ? { lift_id: fromLift.id, lift_name: fromLift.name, resort_id: fromLift.resort_id } : null,
    accessible_lifts: reachable.map(({ lift, resort }) => ({
      lift_id: lift.id,
      lift_name: lift.name,
      resort_id: resort.id,
      resort_name: resort.name,
      status: lift.status,
    })),
    primary,
    message,
    offline: true,
  };
}
