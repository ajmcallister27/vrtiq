// Goal scoring, capacity-aware rider assignment, and reachable next-lift routing.

import { all, get, parseJsonColumn, run } from './db.js';
import { clamp, nowIso, uuid } from './util.js';
import { getLiftStateRow, recalculateLiftWaitState } from './forecast.js';
import { resolveNextLiftChoices } from './connections.js';

export const ROUTING_GOALS = ['most_vert', 'blue_runs', 'shortest_lines', 'balanced'];
export const ACTIVE_ROUTE_WINDOW_MINUTES = 10;

export const GOAL_DESCRIPTIONS = {
  most_vert: 'Most vertical per minute of wait + ride',
  blue_runs: 'Blue-rated terrain with the best vertical pace',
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
      const active = Number(activeCounts[candidate.lift_id || candidate.id] || 0);
      const predicted = Number(candidate.predicted_arrival_wait_minutes || 0);
      const capacity = Math.max(1, Number(candidate.uphill_capacity_per_hour) || 1);
      const effectiveWait = computeEffectiveWait(predicted, active, capacity);
      const vertical = Math.max(0, Number(candidate.vertical_feet) || 0);
      const rideTime = Math.max(0.1, Number(candidate.ride_time_minutes) || 0.1);
      return {
        ...candidate,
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

  if (goal === 'blue_runs') {
    pool = pool.filter((candidate) => candidate.terrain_difficulty.includes('blue'));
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
    if (goal === 'most_vert' || goal === 'blue_runs') {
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

  if (goal === 'shortest_lines') {
    scored.sort((a, b) => a.effective_wait_minutes - b.effective_wait_minutes || b.uphill_capacity_per_hour - a.uphill_capacity_per_hour || a.lift_id.localeCompare(b.lift_id));
  } else {
    scored.sort((a, b) => b.goal_score - a.goal_score || a.effective_wait_minutes - b.effective_wait_minutes || a.lift_id.localeCompare(b.lift_id));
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
  for (const candidate of candidates) {
    const id = candidate.lift_id || candidate.id;
    if (id && activeCounts[id]) localCounts[id] = Number(activeCounts[id]) || 0;
  }

  const rankedInitial = rankCandidates(candidates, goal, localCounts);
  if (rankedInitial.length === 0) {
    return { riderCount, assignments: [], primary: null, qualifying: [], ranked: [] };
  }

  if (riderCount === 1) {
    const selected = rankedInitial[0];
    localCounts[selected.lift_id] = (localCounts[selected.lift_id] || 0) + 1;
    return {
      riderCount,
      primary: selected,
      qualifying: rankedInitial,
      ranked: rankedInitial,
      assignments: [{ lift_id: selected.lift_id, riders: 1 }],
      finalActiveCounts: localCounts,
    };
  }

  const counts = {};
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
    counts[winner.lift_id] = (counts[winner.lift_id] || 0) + 1;
    localCounts[winner.lift_id] = (localCounts[winner.lift_id] || 0) + 1;
  }

  const assignments = Object.entries(counts)
    .map(([lift_id, riders]) => ({ lift_id, riders }))
    .sort((a, b) => b.riders - a.riders || a.lift_id.localeCompare(b.lift_id));

  return {
    riderCount,
    primary: rankedInitial[0],
    qualifying: rankedInitial,
    ranked: rankedInitial,
    assignments,
    finalActiveCounts: localCounts,
  };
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
    let state = await getLiftStateRow(db, lift.id);
    if (!state) state = await recalculateLiftWaitState(db, lift.id, { now });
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
      `SELECT lift_id, SUM(rider_count) AS active FROM routing_recommendations WHERE lift_id IN (${placeholders}) AND recommended_at_utc >= ? GROUP BY lift_id`,
      ...allCandidates.map((candidate) => candidate.lift_id),
      cutoffIso
    );
  }
  const activeCounts = Object.fromEntries(activeRows.map((row) => [row.lift_id, Number(row.active) || 0]));
  const activeBefore = { ...activeCounts };

  const result = assignRiders({
    candidates,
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
    const rankedPool = rankCandidates(allCandidates, goal, activeCounts);
    const top = rankedPool[0] || null;
    if (top && !directIds.has(top.lift_id)) {
      const bridges = candidates
        .filter((candidate) => candidate.status === 'open' && candidate.lift_id !== top.lift_id)
        .sort((a, b) => a.effective_wait_minutes - b.effective_wait_minutes || b.uphill_capacity_per_hour - a.uphill_capacity_per_hour || a.lift_id.localeCompare(b.lift_id));
      for (const bridge of bridges) {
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
    ? [{ lift_id: routeDestination.lift_id, riders: 1 }]
    : result.assignments;
  const recommendedAt = nowIso(now);
  if (persist) {
    for (const assignment of effectiveAssignments) {
      const target = allById.get(assignment.lift_id);
      await run(
        db,
        'INSERT INTO routing_recommendations (id, resort_id, lift_id, recommended_at_utc, goal, rider_count) VALUES (?, ?, ?, ?, ?, ?)',
        uuid(),
        target?.resort_id || sourceResortId,
        assignment.lift_id,
        recommendedAt,
        goal,
        assignment.riders
      );
    }
  }

  const totalAssigned = effectiveAssignments.reduce((sum, item) => sum + item.riders, 0);
  const distribution = effectiveAssignments.map((assignment) => {
    const candidate = allById.get(assignment.lift_id);
    const activeBeforeCount = activeBefore[assignment.lift_id] || 0;
    const activeAfter = activeBeforeCount + assignment.riders;
    return {
      lift_id: assignment.lift_id,
      lift_name: candidate?.name || assignment.lift_id,
      resort_id: candidate?.resort_id || sourceResortId,
      resort_name: candidate?.resort_name || resort.name,
      riders: assignment.riders,
      share_pct: totalAssigned > 0 ? Number(((assignment.riders / totalAssigned) * 100).toFixed(1)) : 0,
      predicted_arrival_wait_minutes: candidate?.predicted_arrival_wait_minutes ?? 0,
      uphill_capacity_per_hour: candidate?.uphill_capacity_per_hour ?? 0,
      active_routed_riders_before: activeBeforeCount,
      active_routed_riders_after: activeAfter,
      effective_wait_after_minutes: Number(computeEffectiveWait(candidate?.predicted_arrival_wait_minutes ?? 0, activeAfter, candidate?.uphill_capacity_per_hour ?? 1).toFixed(1)),
    };
  });

  let primary = null;
  const selectedPrimary = routeDestination
    ? { ...routeDestination, ...rankCandidates([routeDestination], goal, activeCounts)[0] }
    : result.primary;
  if (selectedPrimary) {
    const p = selectedPrimary;
    const activeBeforeCount = activeBefore[p.lift_id] || 0;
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
  if (!primary) {
    if (fromLift) {
      message = goal === 'shortest_lines'
        ? `No open lift you can reach from ${fromLift.name} has a projected wait under 5 minutes right now. Try Balanced.`
        : goal === 'blue_runs'
          ? `No open blue-terrain lift you can reach from ${fromLift.name} is available right now.`
          : `No open lift you can reach from ${fromLift.name} is available right now.`;
    } else {
      message = goal === 'shortest_lines'
        ? 'No open lift has a projected wait under 5 minutes right now. Try Balanced.'
        : goal === 'blue_runs'
          ? 'No open blue-terrain lift is available right now.'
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
    })),
    message,
  };
}

function resortNamesFor(resortId, map, fallback) {
  return map.get(resortId) || fallback;
}
