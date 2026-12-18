import { describe, expect, it } from 'vitest';
import {
  MAX_SURGE_MINUTES, OVERFLOW_WEIGHT, STALENESS_MINUTES,
  calculateQueueLineStates, calculateWaitState, computePredictiveBase, computeSurgeMinutes, effectiveDemandMultiplier, selectBaselineWait,
  selectPowderMultiplier, timeDecayedWeightedMedian,
} from '../../backend/server/lib/forecast.js';

const NOW = new Date('2026-01-17T18:00:00.000Z');

function curve(day_type, hour_local, baseline_wait_minutes) {
  return { lift_id: 'lift-a', day_type, hour_local, baseline_wait_minutes, powder_day_multiplier: 1.35 };
}

const targetLift = {
  id: 'lift-a', resort_id: 'resort-a', name: 'Lift A', status: 'open',
  uphill_capacity_per_hour: 2000, vertical_feet: 1200, ride_time_minutes: 6,
  adjacent_overflow_lift_ids: [],
};
const curvesA = [
  curve('weekday', 10, 10),
  curve('weekend', 10, 20),
  curve('holiday', 10, 30),
];
const liftBClosed = {
  id: 'lift-b', resort_id: 'resort-a', name: 'Lift B', status: 'closed',
  uphill_capacity_per_hour: 1000, adjacent_overflow_lift_ids: ['lift-a'],
};
const liftBOpen = { ...liftBClosed, status: 'open' };
const curvesB = [
  { lift_id: 'lift-b', day_type: 'weekday', hour_local: 10, baseline_wait_minutes: 28 },
  { lift_id: 'lift-b', day_type: 'weekend', hour_local: 10, baseline_wait_minutes: 30 },
];
const curvesByLiftWithClosed = new Map([['lift-a', curvesA], ['lift-b', curvesB]]);

const obs = (minutesAgo, waitSeconds) => ({
  observed_at_utc: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
  wait_seconds: waitSeconds,
});

const baseArgs = (overrides = {}) => ({
  lift: targetLift,
  curves: curvesA,
  snow: { demand_multiplier: 1.2, new_snow_24h_inches: 2 },
  allLifts: [targetLift, liftBClosed],
  curvesByLift: curvesByLiftWithClosed,
  observations: [],
  arrivals: [],
  dayType: 'weekend',
  hourLocal: 10,
  now: NOW,
  ...overrides,
});

describe('baseline curves and snow demand', () => {
  it('selects weekday, weekend, and holiday curves independently', () => {
    expect(selectBaselineWait(curvesA, 'weekday', 10)).toBe(10);
    expect(selectBaselineWait(curvesA, 'weekend', 10)).toBe(20);
    expect(selectBaselineWait(curvesA, 'holiday', 10)).toBe(30);
    expect(selectBaselineWait(curvesA, 'holiday', 23)).toBe(30); // same-day fallback
    expect(selectBaselineWait([], 'weekend', 10)).toBe(0);
  });

  it('applies only supplied snow multipliers and keeps neutral snow at 1', () => {
    expect(effectiveDemandMultiplier({ demand_multiplier: 1.2, new_snow_24h_inches: 5.9 })).toBeCloseTo(1.2, 6);
    expect(effectiveDemandMultiplier({ demand_multiplier: 1, new_snow_24h_inches: 14 })).toBe(1);
    expect(effectiveDemandMultiplier({ demand_multiplier: 1, powder_multiplier: 1.25, new_snow_24h_inches: 6 })).toBeCloseTo(1.25, 6);
    expect(effectiveDemandMultiplier({ demand_multiplier: 1, powder_multiplier: 1.4, new_snow_24h_inches: 14 })).toBeCloseTo(1.4, 6);
    expect(effectiveDemandMultiplier(null)).toBe(1);
  });

  it('uses the right weekend vs weekday baseline when forecasting', () => {
    const weekend = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 0 },
      allLifts: [targetLift], dayType: 'weekend', hourLocal: 10,
    });
    const weekday = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 0 },
      allLifts: [targetLift], dayType: 'weekday', hourLocal: 10,
    });
    expect(weekend.base_wait_minutes).toBeCloseTo(24, 6);
    expect(weekday.base_wait_minutes).toBeCloseTo(12, 6);
  });

  it('applies the per-curve powder multiplier to the forecast wait on powder days', () => {
    const snowy = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 7 },
      allLifts: [targetLift], dayType: 'weekend', hourLocal: 10,
    });
    // curvesA defines powder_day_multiplier 1.35 → 20 * 1.2 * 1.35 = 32.4.
    expect(selectPowderMultiplier(curvesA[1], { demand_multiplier: 1.2, new_snow_24h_inches: 7 })).toBeCloseTo(1.35, 6);
    expect(snowy.base_wait_minutes).toBeCloseTo(20 * 1.2 * 1.35, 6);
    const result = calculateWaitState(baseArgs({ snow: { demand_multiplier: 1.2, new_snow_24h_inches: 7 }, allLifts: [targetLift] }));
    expect(result.displayed_wait_minutes).toBe(32);
    expect(result.data_mode).toBe('predictive_forecast');
    expect(result.diagnostics.powder_multiplier).toBeCloseTo(1.35, 4);
  });

  it('prefers a measured powder multiplier over the curve value', () => {
    const measured = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1, powder_multiplier: 1.5, new_snow_24h_inches: 7 },
      allLifts: [targetLift], dayType: 'weekend', hourLocal: 10,
    });
    expect(selectPowderMultiplier(curvesA[1], { demand_multiplier: 1, powder_multiplier: 1.5, new_snow_24h_inches: 7 })).toBeCloseTo(1.5, 6);
    expect(measured.base_wait_minutes).toBeCloseTo(20 * 1.5, 6);
  });

  it('uses different curve powder multipliers when no measured value exists', () => {
    const baseCurve = { day_type: 'weekend', hour_local: 10, baseline_wait_minutes: 20 };
    const snow = { demand_multiplier: 1.2, new_snow_24h_inches: 8 };
    const low = computePredictiveBase({ targetLift, curves: [{ ...baseCurve, powder_day_multiplier: 1.0 }], snow, allLifts: [targetLift], dayType: 'weekend', hourLocal: 10 });
    const high = computePredictiveBase({ targetLift, curves: [{ ...baseCurve, powder_day_multiplier: 3.0 }], snow, allLifts: [targetLift], dayType: 'weekend', hourLocal: 10 });
    expect(low.base_wait_minutes).toBeCloseTo(20 * 1.2 * 1.0, 6);
    expect(high.base_wait_minutes).toBeCloseTo(20 * 1.2 * 3.0, 6);
    // Below the 6-inch threshold the curve powder multiplier is not applied.
    const light = computePredictiveBase({ targetLift, curves: [{ ...baseCurve, powder_day_multiplier: 3.0 }], snow: { demand_multiplier: 1.2, new_snow_24h_inches: 5.9 }, allLifts: [targetLift], dayType: 'weekend', hourLocal: 10 });
    expect(light.base_wait_minutes).toBeCloseTo(20 * 1.2, 6);
  });
});

describe('closure overflow propagation', () => {
  it('adds proportional overflow from a closed adjacent lift weighted by capacity ratio', () => {
    const predictive = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 2 },
      allLifts: [targetLift, liftBClosed], curvesByLift: curvesByLiftWithClosed,
      dayType: 'weekend', hourLocal: 10,
    });
    // Target base 20 * 1.2 = 24. Closed B forecast 30 * 1.2 = 36. Ratio 1000/2000 = 0.5.
    const expectedOverflow = 36 * 0.5 * OVERFLOW_WEIGHT;
    expect(predictive.overflow_minutes).toBeCloseTo(expectedOverflow, 6);
    expect(predictive.base_wait_minutes).toBeCloseTo(24 + expectedOverflow, 6);
    expect(predictive.overflow_sources).toHaveLength(1);
    expect(predictive.overflow_sources[0]).toMatchObject({ lift_id: 'lift-b', status: 'closed' });
    expect(predictive.overflow_sources[0].capacity_ratio).toBeCloseTo(0.5, 6);
  });

  it('stops overflow when the adjacent lift is open or hold status is cleared', () => {
    const open = computePredictiveBase({
      targetLift, curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 2 },
      allLifts: [targetLift, liftBOpen], curvesByLift: curvesByLiftWithClosed,
      dayType: 'weekend', hourLocal: 10,
    });
    expect(open.overflow_minutes).toBe(0);
    expect(open.base_wait_minutes).toBeCloseTo(24, 6);

    const windHold = calculateWaitState(baseArgs({
      allLifts: [targetLift, { ...liftBClosed, status: 'wind_hold' }],
    }));
    expect(windHold.data_mode).toBe('predictive_forecast');
    expect(windHold.diagnostics.overflow_minutes).toBeCloseTo(36 * 0.5 * 0.65, 6);
    expect(windHold.displayed_wait_minutes).toBe(36); // 24 + 11.7 = 35.7 → 36
  });

  it('scales overflow by the closed lift capacity ratio', () => {
    const small = computePredictiveBase({
      targetLift: { ...targetLift, uphill_capacity_per_hour: 4000 },
      curves: curvesA, snow: { demand_multiplier: 1.2, new_snow_24h_inches: 2 },
      allLifts: [targetLift, liftBClosed], curvesByLift: curvesByLiftWithClosed,
      dayType: 'weekend', hourLocal: 10,
    });
    // Ratio 1000/4000 = 0.25.
    expect(small.overflow_minutes).toBeCloseTo(36 * 0.25 * 0.65, 6);
  });
});

describe('15-minute staleness cutoff and live blending', () => {
  it('uses predictive forecast when there are no observations', () => {
    const result = calculateWaitState(baseArgs({ allLifts: [targetLift] }));
    expect(STALENESS_MINUTES).toBe(15);
    expect(result.data_mode).toBe('predictive_forecast');
    expect(result.displayed_wait_minutes).toBe(24);
    expect(result.predicted_arrival_wait_minutes).toBe(24);
    expect(result.last_live_reading_at).toBeNull();
    expect(result.provenance_label).toBe('Forecasted · Snow & historical trends');
    expect(result.confidence_score).toBeLessThanOrEqual(0.68);
    expect(result.snow_basis).toBe('none');
    expect(result.snow_samples).toBe(0);
  });

  it('reports measured snow basis and sample count when real reports exist', () => {
    const result = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      snow: { demand_multiplier: 1, powder_multiplier: 1.25, new_snow_24h_inches: 7, snow_basis: 'measured', snow_samples: 12 },
      curves: [{ ...curve('weekend', 10, 20), powder_day_multiplier: 1 }],
    }));
    expect(result.displayed_wait_minutes).toBe(25);
    expect(result.snow_basis).toBe('measured');
    expect(result.snow_samples).toBe(12);
    expect(result.diagnostics.snow_basis).toBe('measured');
  });

  it('blends 60% live + 40% predictive for exactly one recent observation', () => {
    const result = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      observations: [obs(5, 600)], // 10 min live vs 24 min forecast → 0.6*10 + 0.4*24 = 15.6 → 16
    }));
    expect(result.data_mode).toBe('blended');
    expect(result.diagnostics.live_wait_minutes).toBe(10);
    expect(result.diagnostics.predictive_base_wait_minutes).toBe(24);
    expect(result.displayed_wait_minutes).toBe(16);
    expect(result.predicted_arrival_wait_minutes).toBe(16);
    expect(result.confidence_score).toBeCloseTo(0.72, 3);
    expect(result.provenance_label).toContain('Blended');
  });

  it('uses live time-decayed weighted median with two or more recent observations', () => {
    const result = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      observations: [obs(6, 600), obs(2, 600)],
    }));
    expect(result.data_mode).toBe('live');
    expect(result.displayed_wait_minutes).toBe(10);
    expect(result.provenance_label).toContain('Live');
    expect(result.confidence_score).toBeGreaterThan(0.8);
    expect(result.last_live_reading_at).toBe(obs(2, 600).observed_at_utc);
  });

  it('excludes observations older than 15 minutes and drops to forecast', () => {
    const stale = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      observations: [obs(15.1, 600), obs(16, 600)],
    }));
    expect(stale.data_mode).toBe('predictive_forecast');
    expect(stale.displayed_wait_minutes).toBe(24);
    expect(stale.last_live_reading_at).toBeNull();

    const recent = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      observations: [obs(14, 600), obs(16, 1800)],
    }));
    expect(recent.data_mode).toBe('blended'); // only one fresh observation
    expect(recent.diagnostics.recent_observation_count).toBe(1);
    expect(recent.last_live_reading_at).toBe(obs(14, 600).observed_at_utc);
  });

  it('lets a fresh RFID throughput reading override passive checkpoint observations', () => {
    const passive = [obs(6, 600), obs(2, 600)];
    const rfid = { ...obs(1, 1800), source: 'rfid_scan' };
    const result = calculateWaitState(baseArgs({ allLifts: [targetLift], observations: [...passive, rfid] }));
    expect(result.data_mode).toBe('live');
    expect(result.displayed_wait_minutes).toBe(30);
    expect(result.provenance_label).toBe('Live · RFID gate throughput');
    expect(result.diagnostics.rfid_override).toBe(true);
    expect(result.last_live_reading_at).toBe(rfid.observed_at_utc);

    // An RFID reading older than 15 minutes is stale and ignored.
    const staleRfid = { ...obs(16, 1800), source: 'rfid_scan' };
    const fallbackResult = calculateWaitState(baseArgs({ allLifts: [targetLift], observations: [...passive, staleRfid] }));
    expect(fallbackResult.data_mode).toBe('live');
    expect(fallbackResult.displayed_wait_minutes).toBe(10);
    expect(fallbackResult.provenance_label).toBe('Live · Passive geofence checkpoints');
    expect(fallbackResult.diagnostics.rfid_override).toBe(false);
  });

  it('computes time-decayed weighted median with a 7.5-minute half-life', () => {
    // Equal timestamps → ordinary weighted median of [10, 15, 25] minutes = 15.
    expect(timeDecayedWeightedMedian([
      { ...obs(5, 600) }, { ...obs(5, 900) }, { ...obs(5, 1500) },
    ], NOW)).toBeCloseTo(15, 6);
    // Old 30-min reading decays to 0.5^(20/7.5) ≈ 0.157 weight, so two fresh 10-min readings dominate.
    expect(timeDecayedWeightedMedian([
      obs(20, 1800), obs(1, 600), obs(1, 600),
    ], NOW)).toBeCloseTo(10, 6);
  });
});

describe('downhill arrival surge', () => {
  const arrival = (minutesAgo) => ({ arrived_at_utc: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), velocity_mps: 9 });

  it('converts recent downhill arrivals into a capped arrival surge adjustment', () => {
    const surge = computeSurgeMinutes([arrival(1), arrival(2), arrival(4), arrival(5), arrival(12), arrival(14)], NOW);
    expect(surge.arrivals_count).toBe(4);
    expect(surge.rate_per_minute).toBeCloseTo(0.4, 6);
    expect(surge.surge_minutes).toBe(2); // round(0.4 * 6)

    const capped = computeSurgeMinutes(Array.from({ length: 30 }, () => arrival(2)), NOW);
    expect(capped.surge_minutes).toBe(MAX_SURGE_MINUTES);
  });

  it('adds surge only to predicted arrival wait, not displayed wait', () => {
    const result = calculateWaitState(baseArgs({
      allLifts: [targetLift],
      observations: [obs(6, 600), obs(2, 600)],
      arrivals: [arrival(1), arrival(2), arrival(3), arrival(4)],
    }));
    expect(result.displayed_wait_minutes).toBe(10);
    expect(result.predicted_arrival_wait_minutes).toBe(12);
    expect(result.diagnostics.surge_minutes).toBe(2);
    expect(result.diagnostics.downhill_arrivals_10m).toBe(4);
  });
});

describe('per-line waits for dual queue lifts', () => {
  const dualLift = { ...targetLift, queue_mode: 'dual' };
  const sideObs = (minutesAgo, waitSeconds, queueSide, source = 'passive_geofence') => ({
    ...obs(minutesAgo, waitSeconds), queue_side: queueSide, source,
  });

  it('times each side from its own fresh observations and keeps the forecast on an unmeasured side', () => {
    const result = calculateQueueLineStates(baseArgs({
      lift: dualLift,
      allLifts: [dualLift, liftBClosed],
      observations: [
        sideObs(2, 300, 'left'), sideObs(1, 300, 'left'),
        sideObs(1, 60, null, 'rfid_scan'),
      ],
    }));
    expect(result.mode).toBe('dual');
    expect(result.sides.left).toMatchObject({ side: 'left', label: 'Left line', data_mode: 'live', displayed_wait_minutes: 5, predicted_arrival_wait_minutes: 5, samples: 2 });
    expect(result.sides.right).toMatchObject({ side: 'right', label: 'Right line', data_mode: 'predictive_forecast', samples: 0 });
    expect(result.sides.right.predicted_arrival_wait_minutes).toBeGreaterThan(result.sides.left.predicted_arrival_wait_minutes);
  });

  it('ignores stale side readings and returns null for a single-line lift', () => {
    const stale = calculateQueueLineStates(baseArgs({
      lift: dualLift,
      allLifts: [dualLift, liftBClosed],
      observations: [sideObs(STALENESS_MINUTES + 10, 120, 'left'), sideObs(STALENESS_MINUTES + 5, 120, 'left')],
    }));
    expect(stale.sides.left.data_mode).toBe('predictive_forecast');
    expect(stale.sides.left.samples).toBe(0);
    expect(calculateQueueLineStates(baseArgs({ lift: targetLift }))).toBeNull();
  });
});
