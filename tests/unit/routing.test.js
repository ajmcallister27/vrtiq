import { describe, expect, it } from 'vitest';
import {
  assignRiders, computeEffectiveWait, expandQueueCandidates, mulberry32, rankCandidates,
  GOAL_DESCRIPTIONS, GOAL_TERRAIN, ROUTING_GOALS,
} from '../../backend/server/lib/routing.js';

const lift = (id, overrides = {}) => ({
  lift_id: id,
  id,
  name: id,
  status: 'open',
  vertical_feet: 1200,
  ride_time_minutes: 6,
  uphill_capacity_per_hour: 2000,
  terrain_difficulty: ['green', 'blue'],
  predicted_arrival_wait_minutes: 4,
  ...overrides,
});

describe('effective wait formula', () => {
  it('computes predicted_arrival_wait + active_routed_riders / (capacity per minute)', () => {
    expect(computeEffectiveWait(5, 0, 2400)).toBe(5);
    expect(computeEffectiveWait(5, 100, 2400)).toBe(7.5);
    expect(computeEffectiveWait(16, 40, 1200)).toBe(18);
    expect(computeEffectiveWait(0, 30, 900)).toBe(2);
  });
});

describe('daily goal ranking', () => {
  const candidates = [
    lift('a-vert', { vertical_feet: 1800, ride_time_minutes: 6, predicted_arrival_wait_minutes: 8, terrain_difficulty: ['blue', 'black'] }),
    lift('b-quick', { vertical_feet: 900, ride_time_minutes: 4, predicted_arrival_wait_minutes: 3, terrain_difficulty: ['green'] }),
    lift('c-blue', { vertical_feet: 1400, ride_time_minutes: 5, predicted_arrival_wait_minutes: 4, terrain_difficulty: ['blue'] }),
    lift('d-closed', { status: 'closed', vertical_feet: 3000, predicted_arrival_wait_minutes: 0 }),
  ];

  it('most_vert ranks vertical_feet / (predicted_arrival_wait + ride_time) and excludes closed lifts', () => {
    const ranked = rankCandidates(candidates, 'most_vert');
    // c-blue 1400/9 = 155.56; b-quick 900/7 = 128.57 (tie with a-vert, lower wait wins); a-vert 1800/14 = 128.57.
    expect(ranked.map((c) => c.lift_id)).toEqual(['c-blue', 'b-quick', 'a-vert']);
    expect(ranked[0].vertical_efficiency).toBeCloseTo(1400 / 9, 2);
    expect(ranked.find((c) => c.lift_id === 'a-vert').vertical_efficiency).toBeCloseTo(1800 / 14, 2);
    expect(ranked.find((c) => c.lift_id === 'b-quick').vertical_efficiency).toBeCloseTo(900 / 7, 2);
    expect(ranked.find((c) => c.lift_id === 'd-closed')).toBeUndefined();
  });

  it('blue_runs filters to lifts with blue terrain', () => {
    const ranked = rankCandidates(candidates, 'blue_runs');
    expect(ranked.map((c) => c.lift_id).sort()).toEqual(['a-vert', 'c-blue']);
    expect(ranked.every((c) => c.terrain_difficulty.includes('blue'))).toBe(true);
  });

  it('covers every terrain goal and keeps goal descriptions in sync', () => {
    expect(ROUTING_GOALS).toEqual(expect.arrayContaining(['green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park']));
    expect(Object.keys(GOAL_TERRAIN)).toEqual(expect.arrayContaining(['green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park']));
    for (const goal of ROUTING_GOALS) expect(GOAL_DESCRIPTIONS[goal]).toBeTruthy();
  });

  it('terrain goals filter by the matching terrain and rank by vertical pace', () => {
    const terrainLifts = [
      lift('green-slow', { terrain_difficulty: ['green'], vertical_feet: 400, ride_time_minutes: 5, predicted_arrival_wait_minutes: 4 }),
      lift('green-fast', { terrain_difficulty: ['green', 'blue'], vertical_feet: 900, ride_time_minutes: 5, predicted_arrival_wait_minutes: 4 }),
      lift('black-one', { terrain_difficulty: ['black'], vertical_feet: 1200 }),
      lift('double-one', { terrain_difficulty: ['double_black'], vertical_feet: 1400 }),
      lift('park-one', { terrain_difficulty: ['terrain_park'], vertical_feet: 700 }),
    ];
    expect(rankCandidates(terrainLifts, 'green_runs').map((c) => c.lift_id)).toEqual(['green-fast', 'green-slow']);
    expect(rankCandidates(terrainLifts, 'blue_runs').map((c) => c.lift_id)).toEqual(['green-fast']);
    expect(rankCandidates(terrainLifts, 'black_runs').map((c) => c.lift_id)).toEqual(['black-one']);
    expect(rankCandidates(terrainLifts, 'double_black_runs').map((c) => c.lift_id)).toEqual(['double-one']);
    expect(rankCandidates(terrainLifts, 'terrain_park').map((c) => c.lift_id)).toEqual(['park-one']);
    expect(rankCandidates([], 'terrain_park')).toEqual([]);
  });

  it('shortest_lines filters to projected waits under 5 minutes', () => {
    const ranked = rankCandidates(candidates, 'shortest_lines');
    expect(ranked.map((c) => c.lift_id).sort()).toEqual(['b-quick', 'c-blue']);
    expect(ranked.every((c) => c.predicted_arrival_wait_minutes < 5)).toBe(true);
    expect(ranked[0].lift_id).toBe('b-quick');
  });

  it('balanced produces finite normalized scores for every open lift', () => {
    const ranked = rankCandidates(candidates, 'balanced');
    expect(ranked).toHaveLength(3);
    for (const c of ranked) {
      expect(Number.isFinite(c.goal_score)).toBe(true);
      expect(c.goal_affinity).toBeGreaterThanOrEqual(0);
      expect(c.goal_affinity).toBeLessThanOrEqual(1);
    }
  });
});

describe('anti-herding load balancer under 100-rider concurrency', () => {
  const threeLifts = [
    lift('cap-3000', { uphill_capacity_per_hour: 3000 }),
    lift('cap-2000', { uphill_capacity_per_hour: 2000 }),
    lift('cap-1000', { uphill_capacity_per_hour: 1000 }),
  ];

  it('single rider picks the top-ranked lift without probabilistic spreading', () => {
    const result = assignRiders({ candidates: threeLifts, count: 1, goal: 'balanced', rng: mulberry32(1) });
    expect(result.assignments).toEqual([{ lift_id: result.primary.lift_id, riders: 1 }]);
    expect(result.qualifying.length).toBe(3);
  });

  it('splits 100 riders across multiple lifts and never dumps all riders on one chair', () => {
    const result = assignRiders({ candidates: threeLifts, count: 100, goal: 'balanced', rng: mulberry32(42) });
    const total = result.assignments.reduce((sum, a) => sum + a.riders, 0);
    expect(result.riderCount).toBe(100);
    expect(total).toBe(100);
    expect(result.assignments.length).toBeGreaterThanOrEqual(3);
    for (const assignment of result.assignments) {
      expect(assignment.riders).toBeGreaterThan(10);
      expect(assignment.riders).toBeLessThan(60);
    }
    const high = result.assignments.find((a) => a.lift_id === 'cap-3000').riders;
    const low = result.assignments.find((a) => a.lift_id === 'cap-1000').riders;
    expect(high).toBeGreaterThan(low);
  });

  it('gives more riders to higher-capacity lifts when waits and terrain are identical', () => {
    const result = assignRiders({ candidates: threeLifts, count: 120, goal: 'balanced', rng: mulberry32(7) });
    const counts = Object.fromEntries(result.assignments.map((a) => [a.lift_id, a.riders]));
    expect(counts['cap-3000']).toBeGreaterThan(counts['cap-2000']);
    expect(counts['cap-2000']).toBeGreaterThan(counts['cap-1000']);
    expect(result.assignments.reduce((sum, a) => sum + a.riders, 0)).toBe(120);
  });

  it('accounts for already active routed riders in effective wait and spreads across qualifying lifts', () => {
    const candidates = threeLifts.map((c) => ({ ...c, predicted_arrival_wait_minutes: 3 }));
    // cap-3000 already absorbed 120 routed riders → +2.4 min effective wait; cap-1000 starts free.
    const result = assignRiders({
      candidates, activeCounts: { 'cap-3000': 120 }, count: 100, goal: 'balanced', rng: mulberry32(99),
    });
    const ids = result.assignments.map((a) => a.lift_id).sort();
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(result.assignments.find((a) => a.lift_id === 'cap-1000').riders).toBeGreaterThanOrEqual(20);
    expect(result.assignments.find((a) => a.lift_id === 'cap-3000').riders).toBeLessThan(60);
  });

  it('returns no assignments when no lift qualifies (all closed or none under 5 minutes)', () => {
    const closed = [lift('closed-a', { status: 'closed' }), lift('closed-b', { status: 'wind_hold' })];
    const none = assignRiders({ candidates: closed, count: 100, goal: 'balanced', rng: mulberry32(1) });
    expect(none.assignments).toEqual([]);
    expect(none.primary).toBeNull();

    const slow = [lift('slow', { predicted_arrival_wait_minutes: 9 })];
    const noShort = assignRiders({ candidates: slow, count: 100, goal: 'shortest_lines', rng: mulberry32(1) });
    expect(noShort.assignments).toEqual([]);
  });

  it('is deterministic for a fixed rng seed', () => {
    const a = assignRiders({ candidates: threeLifts, count: 100, goal: 'balanced', rng: mulberry32(1234) });
    const b = assignRiders({ candidates: threeLifts, count: 100, goal: 'balanced', rng: mulberry32(1234) });
    expect(a.assignments).toEqual(b.assignments);
  });
});

describe('dual queue line routing candidates', () => {
  const sideState = (side, wait) => ({
    side, label: `${side === 'left' ? 'Left' : 'Right'} line`,
    predicted_arrival_wait_minutes: wait, displayed_wait_minutes: wait,
    data_mode: 'live', confidence_score: 0.9, samples: 3,
  });
  const dualLift = lift('dual-lift', {
    queue_mode: 'dual',
    uphill_capacity_per_hour: 2400,
    predicted_arrival_wait_minutes: 3,
    queue_sides: { left: sideState('left', 2), right: sideState('right', 10) },
  });

  it('splits a dual-line lift into two half-capacity side candidates', () => {
    const expanded = expandQueueCandidates([dualLift, lift('single-lift')]);
    expect(expanded).toHaveLength(3);
    const left = expanded.find((c) => c.candidate_key === 'dual-lift::left');
    const right = expanded.find((c) => c.candidate_key === 'dual-lift::right');
    expect(left).toMatchObject({ queue_side: 'left', queue_side_label: 'Left line', predicted_arrival_wait_minutes: 2, uphill_capacity_per_hour: 1200, lift_uphill_capacity_per_hour: 2400 });
    expect(right).toMatchObject({ queue_side: 'right', queue_side_label: 'Right line', predicted_arrival_wait_minutes: 10, uphill_capacity_per_hour: 1200 });
    expect(expanded.find((c) => c.lift_id === 'single-lift')).toMatchObject({ queue_side: null, queue_mode: 'single' });
  });

  it('routes one rider to the faster side and spreads 100 riders over both lines', () => {
    const one = assignRiders({
      candidates: expandQueueCandidates([dualLift]), count: 1, goal: 'balanced', rng: mulberry32(7),
    });
    expect(one.primary).toMatchObject({ lift_id: 'dual-lift', queue_side: 'left' });
    expect(one.assignments).toEqual([{ lift_id: 'dual-lift', riders: 1, queue_side: 'left' }]);

    const hundred = assignRiders({
      candidates: expandQueueCandidates([dualLift]), count: 100, goal: 'balanced', rng: mulberry32(2026),
    });
    const bySide = { left: 0, right: 0 };
    let total = 0;
    for (const assignment of hundred.assignments) {
      expect(assignment.lift_id).toBe('dual-lift');
      bySide[assignment.queue_side] += assignment.riders;
      total += assignment.riders;
    }
    expect(total).toBe(100);
    expect(bySide.left).toBeGreaterThan(bySide.right);
    expect(bySide.right).toBeGreaterThan(0);
  });

  it('keeps legacy whole-lift active counts and ties working without side data', () => {
    const legacyCandidates = expandQueueCandidates([lift('legacy', { queue_mode: 'dual' })]);
    expect(legacyCandidates).toHaveLength(1);
    expect(legacyCandidates[0]).toMatchObject({ lift_id: 'legacy', queue_side: null, queue_mode: 'single' });
    const legacy = assignRiders({ candidates: legacyCandidates, activeCounts: { legacy: 20 }, count: 1, goal: 'balanced' });
    expect(legacy.primary.queue_side).toBeNull();
    expect(legacy.primary.active_routed_riders).toBe(20);
    expect(legacy.primary.effective_wait_minutes).toBe(4.6);
  });
});
