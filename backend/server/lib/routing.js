// Goal scoring, capacity-aware rider assignment, and reachable next-lift routing.

import { all, get, parseJsonColumn, run } from './db.js';
import { clamp, nowIso, uuid } from './util.js';
import { getLiftStateRow, recalculateLiftWaitState } from './forecast.js';
import { resolveNextLiftChoices } from './connections.js';
import {
  QUEUE_SIDES,
  QUEUE_SIDE_HINT,
  QUEUE_SIDE_MIN_ADVANTAGE_MINUTES,
  QUEUE_SIDE_VIEW,
  normalizeQueueMode,
  normalizeQueueSide,
  parseQueueLines,
  queueCandidateKey,
  queueSideHint,
  queueSideLabel,
} from './queue.js';

export const ROUTING_GOALS = ['most_vert', 'green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park', 'shortest_lines', 'balanced'];
export const ACTIVE_ROUTE_WINDOW_MINUTES = 10;

// Terrain goals filter lifts by the terrain they serve and rank the matches by
// vertical pace, the same way blue_runs already does.
export const GOAL_TERRAIN = Object.freeze({
  green_runs: 'green',
  blue_runs: 'blue',
  black_runs: 'black',
  double_black_runs: 'double_black',
  terrain_park: 'terrain_park',
});

const TERRAIN_GOAL_LABELS = {
  green_runs: 'green-terrain',
  blue_runs: 'blue-terrain',
  black_runs: 'black-terrain',
  double_black_runs: 'double-black-terrain',
  terrain_park: 'terrain-park',
};

export const GOAL_DESCRIPTIONS = {
  most_vert: 'Most vertical per minute of wait + ride',
  green_runs: 'Green-rated terrain with the best vertical pace',
  blue_runs: 'Blue-rated terrain with the best vertical pace',
  black_runs: 'Black-rated terrain with the best vertical pace',
  double_black_runs: 'Double-black-rated terrain with the best vertical pace',
  terrain_park: 'Terrain park terrain with the best vertical pace',
  shortest_lines: 'Open lifts with an under-5-minute projected wait',
  balanced: 'Best mix of vertical, wait, and uphill capacity',
};

export function computeEffectiveWait(predictedArrivalWaitMinutes, activeRoutedRiders, uphillCapacityPerHour) {
  const capacityPerMinute = Math.max(1, Number(uphillCapacityPerHour) || 1) / 60;
  return Number(predictedArrivalWaitMinutes || 0) + Number(activeRoutedRiders || 0) / capacityPerMinute;
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function rng() {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getTerrain(candidate) {
  if (Array.isArray(candidate.terrain_difficulty)) return candidate.terrain_difficulty;
  return parseJsonColumn(candidate.terrain_difficulty, []);
}

function baseCandidates(candidates, activeCounts = {}) {
  return candidates
    .filter((candidate) => candidate.status === 'open')
    .map((candidate) => {
      const candidateKey = candidate.candidate_key || candidate.lift_id || candidate.id;
      const active = Number(activeCounts[candidateKey] || 0);
      const predicted = Number(candidate.predicted_arrival_wait_minutes || 0);
      const capacity = Math.max(1, Number(candidate.uphill_capacity_per_hour) || 1);
      const effectiveWait = computeEffectiveWait(predicted, active, capacity);
      const vertical = Math.max(0, Number(candidate.vertical_feet) || 0);
      const rideTime = Math.max(0.1, Number(candidate.ride_time_minutes) || 0.1);
      return {
        ...candidate,
        candidate_key: candidateKey,
        lift_id: candidate.lift_id || candidate.id,
        terrain_difficulty: getTerrain(candidate),
        terrain: getTerrain(candidate),
        predicted_arrival_wait_minutes: predicted,
        uphill_capacity_per_hour: capacity,
        active_routed_riders: active,
        effective_wait_minutes: Number(effectiveWait.toFixed(2)),
        vertical_feet: vertical,
        ride_time_minutes: rideTime,
        vertical_efficiency: Number((vertical / (effectiveWait + rideTime)).toFixed(3)),
      };
    });
}

/**
 * Filter by daily goal and rank qualifying lifts. When activeCounts are zero,
 * most_vert uses vertical_feet / (predicted_arrival_wait_minutes + ride_time_minutes)
 * exactly as specified. With active riders it uses effective projected wait.
 */
export function rankCandidates(candidates, goal = 'balanced', activeCounts = {}) {
  let pool = baseCandidates(candidates, activeCounts);

  const terrainGoal = GOAL_TERRAIN[goal];
  if (terrainGoal) {
    pool = pool.filter((candidate) => candidate.terrain_difficulty.includes(terrainGoal));
  } else if (goal === 'shortest_lines') {
    pool = pool.filter((candidate) => candidate.predicted_arrival_wait_minutes < 5);
  }

  if (pool.length === 0) return [];

  const maxVertEff = Math.max(...pool.map((candidate) => candidate.vertical_efficiency), 0.0001);
  const maxWait = Math.max(...pool.map((candidate) => candidate.effective_wait_minutes), 1);
  const maxCapacity = Math.max(...pool.map((candidate) => candidate.uphill_capacity_per_hour), 1);
  const maxRideEfficiency = Math.max(...pool.map((candidate) => (candidate.vertical_feet + 1) / (candidate.ride_time_minutes + 1)), 1);

  const scored = pool.map((candidate) => {
    let score;
    if (goal === 'most_vert' || terrainGoal) {
      score = candidate.vertical_efficiency;
    } else if (goal === 'shortest_lines') {
      score = 1 / (candidate.effective_wait_minutes + 1);
    } else {
      const waitComponent = 1 - candidate.effective_wait_minutes / (maxWait + 10);
      const capacityComponent = candidate.uphill_capacity_per_hour / maxCapacity;
      const rideComponent = ((candidate.vertical_feet + 1) / (candidate.ride_time_minutes + 1)) / maxRideEfficiency;
      score = 0.45 * (candidate.vertical_efficiency / maxVertEff) + 0.3 * waitComponent + 0.15 * capacityComponent + 0.1 * rideComponent;
    }
    return { ...candidate, goal_score: Number(score.toFixed(5)) };
  });

  const tieKey = (candidate) => String(candidate.candidate_key || candidate.lift_id || '');
  if (goal === 'shortest_lines') {
    scored.sort((a, b) => a.effective_wait_minutes - b.effective_wait_minutes || b.uphill_capacity_per_hour - a.uphill_capacity_per_hour || tieKey(a).localeCompare(tieKey(b)));
  } else {
    scored.sort((a, b) => b.goal_score - a.goal_score || a.effective_wait_minutes - b.effective_wait_minutes || tieKey(a).localeCompare(tieKey(b)));
  }

  const maxScore = Math.max(...scored.map((candidate) => candidate.goal_score), 0.0001);
  return scored.map((candidate) => ({
    ...candidate,
    goal_affinity: clamp(candidate.goal_score / maxScore, 0, 1),
  }));
}

function chooseWeighted(weighted, rng) {
  const total = weighted.reduce((sum, item) => sum + item.weight, 0);
  if (total <= 0) return weighted[0];
  let roll = rng() * total;
  for (const item of weighted) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return weighted[weighted.length - 1];
}

/**
 * Anti-herding assignment:
 * - count === 1 returns the highest-ranked qualifying lift.
 * - count > 1 sequentially draws riders using capacity-weighted probabilities
 *   and an updated effective_wait after every assignment, so a single lift
 *   cannot absorb an artificial surge.
 */
export function assignRiders({ candidates, activeCounts = {}, count = 1, goal = 'balanced', rng = Math.random }) {
  const riderCount = clamp(Math.floor(Number(count) || 1), 1, 500);
  const localCounts = {};
  const keyOf = (candidate) => candidate.candidate_key || candidate.lift_id || candidate.id;
  for (const candidate of candidates) {
    const id = keyOf(candidate);
    if (id && activeCounts[id]) localCounts[id] = Number(activeCounts[id]) || 0;
  }

  const rankedInitial = rankCandidates(candidates, goal, localCounts);
  if (rankedInitial.length === 0) {
    return { riderCount, assignments: [], primary: null, qualifying: [], ranked: [] };
  }

  if (riderCount === 1) {
    const selected = rankedInitial[0];
    const selectedKey = keyOf(selected);
    localCounts[selectedKey] = (localCounts[selectedKey] || 0) + 1;
    const assignment = { lift_id: selected.lift_id, riders: 1 };
    if (selected.queue_side) assignment.queue_side = selected.queue_side;
    return {
      riderCount,
      primary: selected,
      qualifying: rankedInitial,
      ranked: rankedInitial,
      assignments: [assignment],
      finalActiveCounts: localCounts,
    };
  }

  const counts = {};
  const byKey = new Map(candidates.map((candidate) => [keyOf(candidate), candidate]));
  for (let rider = 0; rider < riderCount; rider += 1) {
    // Re-rank on every rider so effective_wait includes the assignments made so far.
    const ranked = rankCandidates(candidates, goal, localCounts);
    if (ranked.length === 0) break;
    const maxAffinity = Math.max(...ranked.map((candidate) => candidate.goal_affinity), 0.0001);
    const weighted = ranked.map((candidate) => {
      const affinity = clamp(candidate.goal_affinity / maxAffinity, 0, 1);
      const waitPenalty = Math.pow(candidate.effective_wait_minutes + 1, 2);
      const weight = (candidate.uphill_capacity_per_hour * (0.5 + 0.5 * affinity)) / waitPenalty;
      return { candidate, weight: Math.max(weight, 0.000001) };
    });
    const winner = chooseWeighted(weighted, rng).candidate;
    const winnerKey = keyOf(winner);
    counts[winnerKey] = (counts[winnerKey] || 0) + 1;
    localCounts[winnerKey] = (localCounts[winnerKey] || 0) + 1;
  }

  const assignments = Object.entries(counts)
    .map(([key, riders]) => {
      const candidate = byKey.get(key);
      const assignment = { lift_id: candidate?.lift_id || key, riders };
      if (candidate?.queue_side) assignment.queue_side = candidate.queue_side;
      return assignment;
    })
    .sort((a, b) => b.riders - a.riders || a.lift_id.localeCompare(b.lift_id) || String(a.queue_side || '').localeCompare(String(b.queue_side || '')));

  return {
    riderCount,
    primary: rankedInitial[0],
    qualifying: rankedInitial,
    ranked: rankedInitial,
    assignments,
    finalActiveCounts: localCounts,
  };
}

/**
 * Turn each dual-line lift into two routing candidates, one per side. Each side
 * gets half the lift capacity so concurrent riders spread across both lines.
 * Single-line lifts stay as one candidate with queue_side null.
 */
export function expandQueueCandidates(candidates, activeCounts = {}) {
  const expanded = [];
  for (const candidate of candidates) {
    const mode = normalizeQueueMode(candidate.queue_mode);
    const sides = candidate.queue_sides || candidate.queue_lines?.sides || null;
    if (mode === 'dual' && sides && sides.left && sides.right) {
      const liftId = candidate.lift_id || candidate.id;
      const fullCapacity = Math.max(1, Number(candidate.uphill_capacity_per_hour) || 1);
      for (const side of QUEUE_SIDES) {
        const sideState = sides[side];
        const confidence = Number(sideState.confidence_score);
        expanded.push({
          ...candidate,
          candidate_key: queueCandidateKey(liftId, side),
          queue_side: side,
          queue_side_label: sideState.label || queueSideLabel(side),
          lift_uphill_capacity_per_hour: fullCapacity,
          uphill_capacity_per_hour: Math.max(1, fullCapacity / 2),
          predicted_arrival_wait_minutes: Number(sideState.predicted_arrival_wait_minutes) || 0,
          displayed_wait_minutes: Number(sideState.displayed_wait_minutes) || 0,
          data_mode: sideState.data_mode || candidate.data_mode || 'predictive_forecast',
          confidence_score: Number.isFinite(confidence) ? confidence : (candidate.confidence_score ?? 0.4),
        });
      }
    } else {
      expanded.push({
        ...candidate,
        candidate_key: candidate.candidate_key || candidate.lift_id || candidate.id,
        queue_side: null,
        queue_side_label: null,
        queue_mode: 'single',
      });
    }
  }
  return expanded;
}

function candidateFullCapacity(candidate) {
  return Math.max(1, Number(candidate.lift_uphill_capacity_per_hour || candidate.uphill_capacity_per_hour) || 1);
}

function queueSideAdvantageMinutes(candidate, activeCounts = {}) {
  if (normalizeQueueMode(candidate.queue_mode) !== 'dual' || !candidate.queue_sides) return Infinity;
  const liftId = candidate.lift_id || candidate.id;
  const sideCapacity = Math.max(1, candidateFullCapacity(candidate) / 2);
  const waits = QUEUE_SIDES.map((side) => computeEffectiveWait(
    Number(candidate.queue_sides[side]?.predicted_arrival_wait_minutes) || 0,
    Number(activeCounts[queueCandidateKey(liftId, side)] || 0),
    sideCapacity
  ));
  return Math.abs(waits[0] - waits[1]);
}

function buildQueueLineSummary(candidate, activeCounts = {}, selectedSide = null) {
  if (normalizeQueueMode(candidate.queue_mode) !== 'dual' || !candidate.queue_sides) return null;
  const liftId = candidate.lift_id || candidate.id;
  const sideCapacity = Math.max(1, candidateFullCapacity(candidate) / 2);
  const sides = {};
  for (const side of QUEUE_SIDES) {
    const source = candidate.queue_sides[side];
    if (!source) continue;
    const active = Number(activeCounts[queueCandidateKey(liftId, side)] || 0);
    const predicted = Number(source.predicted_arrival_wait_minutes) || 0;
    sides[side] = {
      side,
      label: source.label || queueSideLabel(side),
      displayed_wait_minutes: Number(source.displayed_wait_minutes) || 0,
      predicted_arrival_wait_minutes: predicted,
      effective_wait_minutes: Number(computeEffectiveWait(predicted, active, sideCapacity).toFixed(2)),
      data_mode: source.data_mode || 'predictive_forecast',
      confidence_score: Number.isFinite(Number(source.confidence_score)) ? Number(source.confidence_score) : 0.4,
      samples: Number(source.samples) || 0,
      last_live_reading_at: source.last_live_reading_at || null,
      active_routed_riders: active,
      is_recommended: selectedSide === side,
    };
  }
  if (!sides.left || !sides.right) return null;
  return { mode: 'dual', side_view: QUEUE_SIDE_VIEW, side_hint: QUEUE_SIDE_HINT, sides };
}

export async function recommendRoutes(db, { resortId = null, fromLiftId = null, goal = 'balanced', count = 1, now = new Date(), rng = Math.random, persist = true } = {}) {
  if (!ROUTING_GOALS.includes(goal)) {
    throw Object.assign(new Error(`Unknown routing goal '${goal}'`), { statusCode: 400 });
  }

  let sourceResortId = resortId ? String(resortId) : null;
  let fromLift = null;
  let liftRows = [];
  let resortWideRows = [];
  if (fromLiftId) {
    // Next-lift choices are limited to lifts reachable from the lift just ridden.
    const choices = await resolveNextLiftChoices(db, String(fromLiftId));
    if (!choices) throw Object.assign(new Error('Starting lift not found'), { statusCode: 404 });
    fromLift = choices.fromLift;
    sourceResortId = fromLift.resort_id;
    if (choices.liftIds.length > 0) {
      const placeholders = choices.liftIds.map(() => '?').join(',');
      liftRows = await all(db, `SELECT * FROM lifts WHERE id IN (${placeholders}) ORDER BY name ASC`, ...choices.liftIds);
    }
    // A rider can be routed through one accessible lift to a lift at this
    // resort that has the shortest line, even when it is not directly accessible.
    resortWideRows = await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', fromLift.resort_id);
  } else {
    if (!sourceResortId) throw Object.assign(new Error('resort_id is required'), { statusCode: 400 });
    liftRows = await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', sourceResortId);
    resortWideRows = liftRows;
  }

  const resort = await get(db, 'SELECT * FROM resorts WHERE id = ?', sourceResortId);
  if (!resort) {
    throw Object.assign(new Error('Resort not found'), { statusCode: 404 });
  }
  const resortRows = await all(db, 'SELECT id, name FROM resorts');
  const resortNameById = new Map(resortRows.map((row) => [row.id, row.name]));

  const candidateCache = new Map();
  async function buildCandidate(lift) {
    if (candidateCache.has(lift.id)) return candidateCache.get(lift.id);
    const queueMode = normalizeQueueMode(lift.queue_mode);
    let state = await getLiftStateRow(db, lift.id);
    if (!state || (queueMode === 'dual' && !parseQueueLines(state?.queue_sides))) {
      await recalculateLiftWaitState(db, lift.id, { now });
      state = await getLiftStateRow(db, lift.id);
    }
    const queueLines = queueMode === 'dual' ? parseQueueLines(state?.queue_sides) : null;
    const candidate = {
      lift_id: lift.id,
      id: lift.id,
      resort_id: lift.resort_id,
      resort_name: resortNameById.get(lift.resort_id) || lift.resort_id,
      name: lift.name,
      status: lift.status,
      vertical_feet: lift.vertical_feet,
      ride_time_minutes: lift.ride_time_minutes,
      uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
      terrain_difficulty: parseJsonColumn(lift.terrain_difficulty, []),
      queue_mode: queueMode,
      queue_sides: queueLines?.sides || null,
      displayed_wait_minutes: state?.displayed_wait_minutes ?? 0,
      predicted_arrival_wait_minutes: state?.predicted_arrival_wait_minutes ?? 0,
      data_mode: state?.data_mode || 'predictive_forecast',
      confidence_score: state?.confidence_score ?? 0.4,
    };
    candidateCache.set(lift.id, candidate);
    return candidate;
  }

  const candidates = [];
  for (const lift of liftRows) candidates.push(await buildCandidate(lift));
  const directIds = new Set(candidates.map((candidate) => candidate.lift_id));
  const resortWideCandidates = [];
  for (const lift of resortWideRows) {
    if (!directIds.has(lift.id)) resortWideCandidates.push(await buildCandidate(lift));
  }
  const allCandidates = [...candidates];
  const allById = new Map(candidates.map((candidate) => [candidate.lift_id, candidate]));
  for (const candidate of resortWideCandidates) {
    if (!allById.has(candidate.lift_id)) {
      allById.set(candidate.lift_id, candidate);
      allCandidates.push(candidate);
    }
  }

  const cutoffIso = new Date(new Date(now).getTime() - ACTIVE_ROUTE_WINDOW_MINUTES * 60_000).toISOString();
  let activeRows = [];
  if (allCandidates.length > 0) {
    const placeholders = allCandidates.map(() => '?').join(',');
    activeRows = await all(
      db,
      `SELECT lift_id, queue_side, SUM(rider_count) AS active FROM routing_recommendations WHERE lift_id IN (${placeholders}) AND recommended_at_utc >= ? GROUP BY lift_id, queue_side`,
      ...allCandidates.map((candidate) => candidate.lift_id),
      cutoffIso
    );
  }
  const activeCounts = {};
  const legacyLiftActive = {};
  const dualLiftIds = new Set(allCandidates.filter((candidate) => candidate.queue_mode === 'dual' && candidate.queue_sides).map((candidate) => candidate.lift_id));
  for (const row of activeRows) {
    const active = Number(row.active) || 0;
    const side = normalizeQueueSide(row.queue_side);
    if (side) activeCounts[queueCandidateKey(row.lift_id, side)] = active;
    else if (dualLiftIds.has(row.lift_id)) legacyLiftActive[row.lift_id] = active;
    else activeCounts[row.lift_id] = active;
  }
  // Old rows saved before side routing do not name a side. Split them evenly
  // across both sides so neither line looks artificially empty.
  for (const [liftId, active] of Object.entries(legacyLiftActive)) {
    for (const side of QUEUE_SIDES) {
      const key = queueCandidateKey(liftId, side);
      activeCounts[key] = (activeCounts[key] || 0) + active / QUEUE_SIDES.length;
    }
  }
  const activeBefore = { ...activeCounts };

  const expandedDirect = expandQueueCandidates(candidates, activeCounts);
  const expandedAll = expandQueueCandidates(allCandidates, activeCounts);
  const result = assignRiders({
    candidates: expandedDirect,
    activeCounts,
    count: clamp(Math.floor(Number(count) || 1), 1, 500),
    goal,
    rng,
  });

  // If the best lift for the goal across the whole resort is not directly
  // accessible, look for one open accessible lift that can reach it. Ride that
  // bridge lift first, then go to the final goal.
  let routeDestination = null;
  let routeBridge = null;
  if (fromLift && result.riderCount === 1) {
    const rankedPool = rankCandidates(expandedAll, goal, activeCounts);
    const top = rankedPool[0] || null;
    if (top && !directIds.has(top.lift_id)) {
      const bridges = rankCandidates(expandedDirect, 'balanced', activeCounts)
        .sort((a, b) => a.effective_wait_minutes - b.effective_wait_minutes || b.uphill_capacity_per_hour - a.uphill_capacity_per_hour || String(a.candidate_key).localeCompare(String(b.candidate_key)));
      for (const bridge of bridges) {
        if (bridge.status !== 'open' || bridge.lift_id === top.lift_id) continue;
        const bridgeChoices = await resolveNextLiftChoices(db, bridge.lift_id);
        if (bridgeChoices?.liftIds?.includes(top.lift_id)) {
          routeBridge = bridge;
          routeDestination = top;
          break;
        }
      }
    }
  }

  const effectiveAssignments = routeDestination
    ? [{
        lift_id: routeDestination.lift_id,
        riders: 1,
        ...(routeDestination.queue_side ? { queue_side: routeDestination.queue_side } : {}),
      }]
    : result.assignments;
  const recommendedAt = nowIso(now);
  if (persist) {
    for (const assignment of effectiveAssignments) {
      const target = allById.get(assignment.lift_id);
      await run(
        db,
        'INSERT INTO routing_recommendations (id, resort_id, lift_id, recommended_at_utc, goal, rider_count, queue_side) VALUES (?, ?, ?, ?, ?, ?, ?)',
        uuid(),
        target?.resort_id || sourceResortId,
        assignment.lift_id,
        recommendedAt,
        goal,
        assignment.riders,
        normalizeQueueSide(assignment.queue_side)
      );
    }
  }

  // Group side-level assignments back to one row per lift for the response,
  // while keeping the per-side breakdown for dual-line lifts.
  const groupedAssignments = new Map();
  for (const assignment of effectiveAssignments) {
    let entry = groupedAssignments.get(assignment.lift_id);
    if (!entry) {
      entry = { lift_id: assignment.lift_id, riders: 0, sides: {} };
      groupedAssignments.set(assignment.lift_id, entry);
    }
    entry.riders += assignment.riders;
    const side = normalizeQueueSide(assignment.queue_side);
    if (side) entry.sides[side] = (entry.sides[side] || 0) + assignment.riders;
  }
  const totalAssigned = effectiveAssignments.reduce((sum, item) => sum + item.riders, 0);
  const distribution = [...groupedAssignments.values()].map((entry) => {
    const candidate = allById.get(entry.lift_id);
    const isDual = candidate?.queue_mode === 'dual' && candidate.queue_sides;
    const activeBeforeCount = isDual
      ? QUEUE_SIDES.reduce((sum, side) => sum + Number(activeBefore[queueCandidateKey(entry.lift_id, side)] || 0), 0)
      : Number(activeBefore[entry.lift_id] || 0);
    const activeAfter = activeBeforeCount + entry.riders;
    const row = {
      lift_id: entry.lift_id,
      lift_name: candidate?.name || entry.lift_id,
      resort_id: candidate?.resort_id || sourceResortId,
      resort_name: candidate?.resort_name || resort.name,
      riders: entry.riders,
      share_pct: totalAssigned > 0 ? Number(((entry.riders / totalAssigned) * 100).toFixed(1)) : 0,
      predicted_arrival_wait_minutes: candidate?.predicted_arrival_wait_minutes ?? 0,
      uphill_capacity_per_hour: candidate?.uphill_capacity_per_hour ?? 0,
      active_routed_riders_before: activeBeforeCount,
      active_routed_riders_after: activeAfter,
      effective_wait_after_minutes: Number(computeEffectiveWait(candidate?.predicted_arrival_wait_minutes ?? 0, activeAfter, candidate?.uphill_capacity_per_hour ?? 1).toFixed(1)),
    };
    if (isDual) {
      const sideCapacity = Math.max(1, (Number(candidate.uphill_capacity_per_hour) || 1) / 2);
      row.queue_sides = Object.fromEntries(QUEUE_SIDES.map((side) => {
        const before = Number(activeBefore[queueCandidateKey(entry.lift_id, side)] || 0);
        const riders = entry.sides[side] || 0;
        const sideWait = Number(candidate.queue_sides[side]?.predicted_arrival_wait_minutes) || 0;
        return [side, {
          riders,
          predicted_arrival_wait_minutes: sideWait,
          active_routed_riders_before: before,
          active_routed_riders_after: before + riders,
          effective_wait_after_minutes: Number(computeEffectiveWait(sideWait, before + riders, sideCapacity).toFixed(1)),
        }];
      }));
    }
    return row;
  });

  let primary = null;
  const selectedPrimary = routeDestination
    ? { ...routeDestination, ...rankCandidates([routeDestination], goal, activeCounts)[0] }
    : result.primary;
  if (selectedPrimary) {
    const p = selectedPrimary;
    const selectedSide = normalizeQueueSide(p.queue_side);
    let recommendedSide = selectedSide;
    if (selectedSide && normalizeQueueMode(p.queue_mode) === 'dual') {
      // Do not name a side when the two effective waits are effectively tied.
      if (queueSideAdvantageMinutes(p, activeCounts) < QUEUE_SIDE_MIN_ADVANTAGE_MINUTES) {
        recommendedSide = null;
      }
    }
    const activeBeforeCount = selectedSide
      ? Number(activeBefore[queueCandidateKey(p.lift_id, selectedSide)] ?? 0)
      : Number(activeBefore[p.lift_id] ?? 0);
    const queueLines = buildQueueLineSummary(p, activeBefore, recommendedSide);
    primary = {
      lift_id: p.lift_id,
      lift_name: p.name,
      resort_id: p.resort_id,
      resort_name: p.resort_name,
      predicted_arrival_wait_minutes: p.predicted_arrival_wait_minutes,
      displayed_wait_minutes: p.displayed_wait_minutes,
      ride_time_minutes: p.ride_time_minutes,
      vertical_feet: p.vertical_feet,
      uphill_capacity_per_hour: p.uphill_capacity_per_hour,
      effective_wait_minutes: p.effective_wait_minutes,
      active_routed_riders_before: activeBeforeCount,
      goal_score: p.goal_score,
      data_mode: p.data_mode,
      queue_mode: normalizeQueueMode(p.queue_mode),
      queue_side: recommendedSide,
      queue_side_label: recommendedSide ? queueSideLabel(recommendedSide) : null,
      queue_side_wait_minutes: recommendedSide ? p.predicted_arrival_wait_minutes : null,
      queue_side_view: recommendedSide ? QUEUE_SIDE_VIEW : null,
      queue_side_hint: recommendedSide ? queueSideHint(recommendedSide) : null,
      ...(queueLines ? { queue_lines: queueLines } : {}),
      via_lift_id: routeBridge?.lift_id || null,
      via_lift_name: routeBridge?.name || null,
      final_goal: Boolean(routeBridge),
      route: routeBridge ? [
        { lift_id: routeBridge.lift_id, lift_name: routeBridge.name, role: 'first_lift' },
        { lift_id: p.lift_id, lift_name: p.name, role: 'final_goal' },
      ] : null,
      reason: routeBridge
        ? `Not directly accessible from ${fromLift.name}; ride ${routeBridge.name} first. ${GOAL_DESCRIPTIONS[goal]}.`
        : GOAL_DESCRIPTIONS[goal],
    };
  }

  let message = `Recommended ${primary?.lift_name || 'no lift'}: ${primary?.predicted_arrival_wait_minutes ?? 0} min projected wait.`;
  if (primary?.queue_side_label) {
    const sideName = String(primary.queue_side || '').toLowerCase();
    const sideHint = sideName === 'left' || sideName === 'right'
      ? ` (${sideName} as you ski toward the bottom of the lift)`
      : ' (as you ski toward the bottom of the lift)';
    message = `Recommended ${primary.lift_name}: use the ${primary.queue_side_label.toLowerCase()}${sideHint} — ${primary.predicted_arrival_wait_minutes} min projected wait.`;
  }
  if (!primary) {
    const terrainLabel = TERRAIN_GOAL_LABELS[goal] || null;
    if (fromLift) {
      message = goal === 'shortest_lines'
        ? `No open lift you can reach from ${fromLift.name} has a projected wait under 5 minutes right now. Try Balanced.`
        : terrainLabel
          ? `No open ${terrainLabel} lift you can reach from ${fromLift.name} is available right now.`
          : `No open lift you can reach from ${fromLift.name} is available right now.`;
    } else {
      message = goal === 'shortest_lines'
        ? 'No open lift has a projected wait under 5 minutes right now. Try Balanced.'
        : terrainLabel
          ? `No open ${terrainLabel} lift is available right now.`
          : 'No open lifts are available right now.';
    }
  } else if (routeBridge && primary) {
    message = `Take ${primary.via_lift_name} first, then go to ${primary.lift_name}. Your final goal is ${primary.lift_name}: ${primary.predicted_arrival_wait_minutes} min projected wait.`;
  } else if (result.riderCount > 1) {
    message = `Split ${totalAssigned} riders across ${distribution.length} lift${distribution.length === 1 ? '' : 's'} using live capacity and effective wait.`;
  }

  return {
    resort_id: sourceResortId,
    resort_name: resort.name,
    from_lift: fromLift ? {
      lift_id: fromLift.id,
      lift_name: fromLift.name,
      resort_id: fromLift.resort_id,
      resort_name: resortNamesFor(fromLift.resort_id, resortNameById, resort.name),
      next_lift_mode: fromLift.next_lift_mode || 'auto',
    } : null,
    accessible_lifts: candidates.map((c) => ({
      lift_id: c.lift_id,
      lift_name: c.name,
      resort_id: c.resort_id,
      resort_name: c.resort_name,
      status: c.status,
    })),
    goal,
    count: result.riderCount,
    persisted: Boolean(persist),
    preview: !persist,
    generated_at: recommendedAt,
    window_minutes: ACTIVE_ROUTE_WINDOW_MINUTES,
    primary,
    distribution,
    qualifying_lifts: result.qualifying.map((c) => ({
      lift_id: c.lift_id,
      lift_name: c.name,
      resort_id: c.resort_id,
      resort_name: c.resort_name,
      goal_score: c.goal_score,
      effective_wait_minutes: c.effective_wait_minutes,
      predicted_arrival_wait_minutes: c.predicted_arrival_wait_minutes,
      uphill_capacity_per_hour: c.uphill_capacity_per_hour,
      queue_side: normalizeQueueSide(c.queue_side),
      queue_side_label: c.queue_side ? queueSideLabel(c.queue_side) : null,
    })),
    message,
  };
}

function resortNamesFor(resortId, map, fallback) {
  return map.get(resortId) || fallback;
}
