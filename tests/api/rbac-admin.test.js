import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs, makeSnowApiFetch, square } from './helpers.js';

function fullCurves(baseline) {
  const rows = [];
  for (const day of ['weekday', 'weekend', 'holiday']) {
    for (let hour = 0; hour < 24; hour += 1) {
      rows.push({ day_type: day, hour_local: hour, baseline_wait_minutes: baseline, powder_day_multiplier: 1.35 });
    }
  }
  return rows;
}

function testBundle() {
  return {
    resort: {
      id: 'test-ridge',
      name: 'Test Ridge',
      region: 'Test Range, WA',
      timezone: 'America/Los_Angeles',
      pass_tier: 'mid_tier',
      base_elevation_ft: 4000,
      summit_elevation_ft: 6000,
      perimeter_polygon: square(-120.5, 47.5, 0.01, 0.01),
    },
    snow_conditions: {
      new_snow_24h_inches: 8, base_depth_inches: 64, surface_condition: 'Powder', wind_mph: 4, demand_multiplier: 1.0,
    },
    lifts: [
      {
        id: 'test-ridge-express', name: 'Ridge Express', lift_type: 'high_speed_quad', status: 'open',
        active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
        snowboard_friendly: true, traverse_warning: null, vertical_feet: 1400, ride_time_minutes: 6,
        uphill_capacity_per_hour: 1800, adjacent_overflow_lift_ids: ['test-ridge-quad'],
        queue_entry_geofence: square(-120.501, 47.495), chair_load_geofence: square(-120.5, 47.495),
        top_unload_geofence: square(-120.5, 47.505),
      },
      {
        id: 'test-ridge-quad', name: 'Ridge Quad', lift_type: 'fixed_grip', status: 'closed',
        active_runs_count: 0, total_runs_count: 4, terrain_difficulty: ['blue', 'black'],
        snowboard_friendly: false, traverse_warning: 'Flat traverse back to base', vertical_feet: 900, ride_time_minutes: 7,
        uphill_capacity_per_hour: 900, adjacent_overflow_lift_ids: ['test-ridge-express'],
        queue_entry_geofence: square(-120.503, 47.495), chair_load_geofence: square(-120.502, 47.495),
        top_unload_geofence: square(-120.502, 47.503),
      },
    ],
  };
}

describe('admin access, snow insights, resort lifecycle, and lift status', () => {
  let fixture;
  let { db, app } = {};
  let superToken;
  let operatorToken;
  let failSnow = false;

  beforeAll(async () => {
    fixture = await createFixture({ snowFetch: makeSnowApiFetch({ fail: () => failSnow }) });
    db = fixture.db;
    app = fixture.app;
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    operatorToken = await loginAs(app, SEED_ACCOUNTS.alpentalOperator);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('rejects unauthenticated admin access, invalid credentials, and removed B2B routes', async () => {
    expect((await request(app).get('/api/v1/admin/resorts')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/insights/snow')).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/snow/refresh').send({})).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/resorts').send({})).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/telemetry/health')).status).toBe(401);
    expect((await request(app).get('/api/v1/b2b/resorts')).status).toBe(404);
    expect((await request(app).get('/api/v1/b2b/overview')).status).toBe(404);
    const badLogin = await request(app).post('/api/v1/auth/login').send({ email: SEED_ACCOUNTS.superAdmin.email, password: 'wrong-password' });
    expect(badLogin.status).toBe(401);
    const noBody = await request(app).post('/api/v1/auth/login').send({});
    expect(noBody.status).toBe(400);
  });

  it('scopes resort operators to their assigned resort across admin routes', async () => {
    const list = await request(app).get('/api/v1/admin/resorts').set(auth(operatorToken));
    expect(list.status).toBe(200);
    expect(list.body.role).toBe('resort_operator');
    expect(list.body.resorts.map((r) => r.id)).toEqual(['alpental']);

    const own = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(operatorToken));
    expect(own.status).toBe(200);
    expect(own.body.resort.id).toBe('alpental');

    const other = await request(app).get('/api/v1/admin/resorts/snoqualmie-west').set(auth(operatorToken));
    expect(other.status).toBe(403);
    expect((await request(app).post('/api/v1/admin/lifts/julies/status').set(auth(operatorToken)).send({ status: 'closed' })).status).toBe(403);

    // Snow insight graph is scoped too.
    const insight = await request(app).get('/api/v1/admin/insights/snow').set(auth(operatorToken));
    expect(insight.status).toBe(200);
    expect(insight.body.insight.resort.id).toBe('alpental');
    expect(insight.body.resorts.map((r) => r.id)).toEqual(['alpental']);
    expect((await request(app).get('/api/v1/admin/insights/snow').query({ resort_id: 'snoqualmie-west' }).set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/snow/refresh').set(auth(operatorToken)).send({ resort_id: 'snoqualmie-west' })).status).toBe(403);

    // Operator-level restrictions.
    expect((await request(app).post('/api/v1/admin/resorts').set(auth(operatorToken)).send({ name: 'Nope' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(operatorToken)).send(testBundle())).status).toBe(403);
    expect((await request(app).delete('/api/v1/admin/resorts/alpental').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/users').set(auth(operatorToken)).send({ email: 'x@y.z', password: 'password123' })).status).toBe(403);

    // Telemetry scope.
    expect((await request(app).get('/api/v1/admin/telemetry/health').set(auth(operatorToken))).status).toBe(200);
    expect((await request(app).get('/api/v1/admin/telemetry/health').query({ resort_id: 'snoqualmie-west' }).set(auth(operatorToken))).status).toBe(403);
  });

  it('serves the snow insight graph for super admins and refreshes snow from the weather API', async () => {
    const resorts = await request(app).get('/api/v1/admin/resorts').set(auth(superToken));
    expect(resorts.status).toBe(200);
    expect(resorts.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-west']);
    expect(resorts.body.resorts.every((r) => r.lift_count === 5 && typeof r.snow.base_depth_inches === 'number')).toBe(true);

    const before = await request(app).get('/api/v1/admin/insights/snow').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(before.status).toBe(200);
    const insight = before.body.insight;
    expect(insight.resort).toMatchObject({ id: 'alpental', name: 'Alpental' });
    expect(insight.days).toHaveLength(7);
    expect(insight.days.map((d) => d.short)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(insight.conditions.map((c) => c.key)).toEqual(['powder', 'fresh', 'light', 'none', 'rain']);
    expect(insight.typical_daily_visitors).toBeGreaterThan(0);
    for (const day of insight.days) {
      expect(day.typical_visitors).toBeGreaterThan(0);
      for (const condition of insight.conditions) {
        expect(day.scenarios[condition.key].expected_visitors).toBeGreaterThan(0);
        expect(day.scenarios[condition.key].change_pct).toBe(Math.round((condition.multiplier - 1) * 100));
      }
    }
    const saturday = insight.days.find((d) => d.short === 'Sat');
    expect(saturday.scenarios.powder.expected_visitors).toBe(Math.round(insight.typical_daily_visitors * 1.28 * 1.32));
    expect(saturday.scenarios.rain.expected_visitors).toBeLessThan(saturday.scenarios.none.expected_visitors);
    expect(saturday.scenarios.powder.expected_visitors).toBeGreaterThan(saturday.scenarios.none.expected_visitors);
    expect(insight.days.filter((d) => d.is_today)).toHaveLength(1);
    const today = insight.days.find((d) => d.is_today);
    expect(insight.current.today_visitors).toBe(today.scenarios[insight.current.scenario_key].expected_visitors);

    // Refresh pulls live snow data from the weather API and recalculates lift predictions.
    const refreshed = await request(app).post('/api/v1/admin/snow/refresh').set(auth(superToken)).send({ resort_id: 'alpental' });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.ok).toBe(true);
    expect(refreshed.body.snow).toMatchObject({
      source: 'open-meteo',
      new_snow_24h_inches: 1,
      base_depth_inches: 48,
      surface_condition: 'Light fresh snow',
      wind_mph: 8,
      temperature_f: 25,
      demand_multiplier: 1.03,
    });
    expect(refreshed.body.snow.fetched_at).toBeTruthy();
    expect(refreshed.body.snow.forecast).toHaveLength(2);
    expect(refreshed.body.insight.current.scenario_key).toBe('light');
    expect(refreshed.body.insight.snow.source).toBe('open-meteo');

    const board = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(board.status).toBe(200);
    const alpen = board.body.resorts[0];
    expect(alpen.snow.source).toBe('open-meteo');
    expect(alpen.snow.forecast).toHaveLength(2);
    const forecastLift = alpen.lifts.find((lift) => lift.id === 'st-bernard');
    expect(forecastLift.state.data_mode).toBe('predictive_forecast');
    expect(forecastLift.state.forecast.snow_multiplier).toBeCloseTo(1.03, 4);
    expect(forecastLift.state.forecast.wait_minutes).toBeGreaterThanOrEqual(forecastLift.state.forecast.wait_without_snow_minutes);
    expect(forecastLift.state.forecast.snow_impact_minutes).toBeGreaterThanOrEqual(0);

    // If the weather service fails, the last saved snow report stays in place.
    failSnow = true;
    const failed = await request(app).post('/api/v1/admin/snow/refresh').set(auth(superToken)).send({ resort_id: 'alpental' });
    expect(failed.status).toBe(200);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.error).toBeTruthy();
    expect(failed.body.snow.source).toBe('open-meteo');
    expect(failed.body.insight.snow.source).toBe('open-meteo');
    failSnow = false;
  });

  it('imports a resort bundle with default curves and geofences', async () => {
    const response = await request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(superToken)).send(testBundle());
    expect(response.status).toBe(201);
    const detail = response.body;
    expect(detail.resort).toMatchObject({
      id: 'test-ridge', name: 'Test Ridge', pass_tier: 'mid_tier', is_active: true, has_rfid_key: false,
    });
    expect(detail.resort.perimeter_polygon.type).toBe('Polygon');
    expect(detail.snow).toMatchObject({ new_snow_24h_inches: 8, base_depth_inches: 64, surface_condition: 'Powder', demand_multiplier: 1 });
    expect(detail.lifts).toHaveLength(2);
    for (const lift of detail.lifts) {
      expect(lift.curves).toHaveLength(72);
      expect(['weekday', 'weekend', 'holiday']).toEqual(expect.arrayContaining([...new Set(lift.curves.map((c) => c.day_type))]));
      expect(lift.queue_entry_geofence.type).toBe('Polygon');
      expect(lift.chair_load_geofence.type).toBe('Polygon');
      expect(lift.top_unload_geofence.type).toBe('Polygon');
      expect(lift.state).toBeTruthy();
      expect(lift.state.forecast).toEqual(expect.objectContaining({
        wait_minutes: expect.any(Number),
        snow_impact_minutes: expect.any(Number),
        snow_multiplier: expect.any(Number),
      }));
    }

    const duplicate = await request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(superToken)).send(testBundle());
    expect(duplicate.status).toBe(409);
    const emptyBundle = await request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(superToken)).send({ resort: { name: 'No Lifts' }, lifts: [] });
    expect(emptyBundle.status).toBe(400);

    const board = await request(app).get('/api/v1/board').query({ resorts: 'test-ridge' });
    expect(board.status).toBe(200);
    expect(board.body.resorts[0]).toMatchObject({ id: 'test-ridge', name: 'Test Ridge' });
    expect(board.body.resorts[0].lifts).toHaveLength(2);
    expect(board.body.resorts[0].summary.open_lifts_count).toBe(1);

    expect((await request(app).get('/api/v1/admin/resorts/test-ridge').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/test-ridge/lifts').set(auth(operatorToken)).send({})).status).toBe(403);
  });

  it('saves curves, computes snow-adjusted closure overflow, edits lift status, and creates/deletes a lift', async () => {
    const saveTarget = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express/curves')
      .set(auth(superToken))
      .send({ curves: fullCurves(10) });
    expect(saveTarget.status).toBe(200);
    expect(saveTarget.body.curves).toHaveLength(72);

    const saveClosed = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-quad/curves')
      .set(auth(superToken))
      .send({ curves: fullCurves(20) });
    expect(saveClosed.status).toBe(200);

    const defaultGen = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express/curves')
      .set(auth(superToken))
      .send({ generate_default: true });
    expect(defaultGen.status).toBe(200);
    expect(defaultGen.body.curves).toHaveLength(72);

    // Restore deterministic curves for the overflow check.
    await request(app).put('/api/v1/admin/lifts/test-ridge-express/curves').set(auth(superToken)).send({ curves: fullCurves(10) });
    await request(app).put('/api/v1/admin/lifts/test-ridge-quad/curves').set(auth(superToken)).send({ curves: fullCurves(20) });

    // Manual snow edits and removed feature routes are gone.
    expect((await request(app).put('/api/v1/admin/resorts/test-ridge/snow').set(auth(superToken)).send({ new_snow_24h_inches: 0 })).status).toBe(404);
    expect((await request(app).post('/api/v1/admin/resorts/test-ridge/seed-tokens').set(auth(superToken)).send({ group_label: 'X' })).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/resorts/test-ridge/sponsors').set(auth(superToken))).status).toBe(404);
    expect((await request(app).post('/api/v1/admin/resorts/test-ridge/feed/test').set(auth(superToken)).send({})).status).toBe(404);

    // Trigger recalculation through a lift status update.
    const open = await request(app)
      .post('/api/v1/admin/lifts/test-ridge-express/status')
      .set(auth(superToken))
      .send({ status: 'open', active_runs_count: 5 });
    expect(open.status).toBe(200);

    const detail = await request(app).get('/api/v1/admin/resorts/test-ridge').set(auth(superToken));
    expect(detail.status).toBe(200);
    const express = detail.body.lifts.find((l) => l.id === 'test-ridge-express');
    const quad = detail.body.lifts.find((l) => l.id === 'test-ridge-quad');
    expect(quad.status).toBe('closed');
    // 8 in new snow + demand 1.0 → powder curve 1.35.
    // Target 10 * 1.35 = 13.5; closed lift overflow 20 * 1.35 * (900/1800) * 0.65 = 8.775 → 22.275 → 22.
    expect(express.state.displayed_wait_minutes).toBe(22);
    expect(express.state.data_mode).toBe('predictive_forecast');
    expect(express.state.forecast).toMatchObject({
      wait_minutes: 22,
      wait_without_snow_minutes: 17,
      snow_impact_minutes: 6,
    });
    expect(express.state.forecast.snow_multiplier).toBeCloseTo(1.35, 4);
    expect(express.active_runs_count).toBe(5);

    // Manual status change to wind_hold propagates to the board.
    const hold = await request(app)
      .post('/api/v1/admin/lifts/test-ridge-express/status')
      .set(auth(superToken))
      .send({ status: 'wind_hold' });
    expect(hold.status).toBe(200);
    expect(hold.body.lift.status).toBe('wind_hold');
    const badStatus = await request(app).post('/api/v1/admin/lifts/test-ridge-express/status').set(auth(superToken)).send({ status: 'sleeping' });
    expect(badStatus.status).toBe(400);
    await request(app).post('/api/v1/admin/lifts/test-ridge-express/status').set(auth(superToken)).send({ status: 'open', active_runs_count: 4 });

    // Lift edit.
    const edited = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express')
      .set(auth(superToken))
      .send({ snowboard_friendly: false, traverse_warning: 'New flat exit', uphill_capacity_per_hour: 2000 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ snowboard_friendly: false, traverse_warning: 'New flat exit', uphill_capacity_per_hour: 2000 });

    // Lift creation requires all three geofences.
    const missingZones = await request(app)
      .post('/api/v1/admin/resorts/test-ridge/lifts')
      .set(auth(superToken))
      .send({ name: 'Incomplete Lift', queue_entry_geofence: square(-120.504, 47.495) });
    expect(missingZones.status).toBe(400);

    const newLiftPayload = {
      id: 'test-ridge-bunny', name: 'Bunny Surface', lift_type: 'surface', status: 'open',
      active_runs_count: 1, total_runs_count: 1, terrain_difficulty: ['green'], snowboard_friendly: true,
      vertical_feet: 250, ride_time_minutes: 2.5, uphill_capacity_per_hour: 800, adjacent_overflow_lift_ids: [],
      queue_entry_geofence: square(-120.505, 47.495), chair_load_geofence: square(-120.5045, 47.495),
      top_unload_geofence: square(-120.505, 47.497),
    };
    const createdLift = await request(app).post('/api/v1/admin/resorts/test-ridge/lifts').set(auth(superToken)).send(newLiftPayload);
    expect(createdLift.status).toBe(201);
    expect(createdLift.body).toMatchObject({ id: 'test-ridge-bunny', name: 'Bunny Surface', status: 'open' });
    expect(createdLift.body.curves).toEqual([]);

    const generatedForNewLift = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-bunny/curves')
      .set(auth(superToken))
      .send({ generate_default: true });
    expect(generatedForNewLift.status).toBe(200);
    expect(generatedForNewLift.body.curves).toHaveLength(72);

    const listAfterCreate = await request(app).get('/api/v1/admin/resorts/test-ridge').set(auth(superToken));
    expect(listAfterCreate.body.lifts).toHaveLength(3);

    const removed = await request(app).delete('/api/v1/admin/lifts/test-ridge-bunny').set(auth(superToken));
    expect(removed.status).toBe(200);
    const listAfterDelete = await request(app).get('/api/v1/admin/resorts/test-ridge').set(auth(superToken));
    expect(listAfterDelete.body.lifts).toHaveLength(2);
    expect(listAfterDelete.body.lifts.some((l) => l.id === 'test-ridge-bunny')).toBe(false);

    const health = await request(app).get('/api/v1/admin/telemetry/health').query({ resort_id: 'test-ridge' }).set(auth(superToken));
    expect(health.status).toBe(200);
    expect(health.body.anonymization_audit.verified_zero_pii).toBe(true);
    expect(health.body.coverage.lifts_total).toBe(2);
  });

  it('rejects self-intersecting, zero-area, malformed-hole, and out-of-perimeter geofences', async () => {
    const base = testBundle();
    const postBundle = (mutate) => {
      const bundle = JSON.parse(JSON.stringify(base));
      mutate(bundle);
      return request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(superToken)).send(bundle);
    };

    const bowTie = {
      type: 'Polygon',
      coordinates: [[[-120.5, 47.5], [-120.49, 47.51], [-120.49, 47.5], [-120.5, 47.51], [-120.5, 47.5]]],
    };
    const bowTieRes = await postBundle((bundle) => {
      bundle.resort.id = 'bad-bowtie';
      bundle.resort.perimeter_polygon = bowTie;
    });
    expect(bowTieRes.status).toBe(400);
    expect(bowTieRes.body.error).toMatch(/self-intersect/i);

    const zeroArea = { type: 'Polygon', coordinates: [[[-120.5, 47.5], [-120.49, 47.5], [-120.48, 47.5], [-120.5, 47.5]]] };
    const zeroAreaRes = await postBundle((bundle) => {
      bundle.resort.id = 'bad-zero-area';
      bundle.resort.perimeter_polygon = zeroArea;
    });
    expect(zeroAreaRes.status).toBe(400);
    expect(zeroAreaRes.body.error).toMatch(/non-zero area/i);

    const outer = square(-120.5, 47.5, 0.01, 0.01).coordinates[0];
    const outsideHole = square(-120.6, 47.5, 0.001, 0.001).coordinates[0];
    const badHoleRes = await postBundle((bundle) => {
      bundle.resort.id = 'bad-hole';
      bundle.resort.perimeter_polygon = { type: 'Polygon', coordinates: [outer, outsideHole] };
    });
    expect(badHoleRes.status).toBe(400);
    expect(badHoleRes.body.error).toMatch(/hole/i);

    const outsideZoneRes = await postBundle((bundle) => {
      bundle.resort.id = 'bad-zone';
      bundle.lifts[0].id = 'bad-zone-express';
      bundle.lifts[1].id = 'bad-zone-quad';
      bundle.lifts[0].queue_entry_geofence = square(-120.7, 47.5);
    });
    expect(outsideZoneRes.status).toBe(400);
    expect(outsideZoneRes.body.error).toMatch(/inside the resort perimeter/i);
    const rolledBack = await request(app).get('/api/v1/admin/resorts/bad-zone').set(auth(superToken));
    expect(rolledBack.status).toBe(404);

    const shrink = await request(app)
      .put('/api/v1/admin/resorts/test-ridge')
      .set(auth(superToken))
      .send({ perimeter_polygon: square(-120.7, 47.6, 0.001, 0.001) });
    expect(shrink.status).toBe(400);
    expect(shrink.body.error).toMatch(/inside the resort perimeter/i);
  });
});
