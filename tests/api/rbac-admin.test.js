import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { get, run } from '../../backend/server/lib/db.js';
import { recalculateResortWaitStates } from '../../backend/server/lib/forecast.js';
import { waitForResortSetupTasks } from '../../backend/server/lib/resortSetup.js';
import { getLocalParts, uuid } from '../../backend/server/lib/util.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs, makeGeocodeFetch, makeSnowApiFetch, square, getAppToken, appAccess } from './helpers.js';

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
  let appToken;
  let superToken;
  let operatorToken;
  let failSnow = false;
  let geocodeFetch;

  beforeAll(async () => {
    geocodeFetch = makeGeocodeFetch();
    fixture = await createFixture({ snowFetch: makeSnowApiFetch({ fail: () => failSnow }), geocodeFetch });
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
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
    expect(resorts.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-central', 'snoqualmie-west']);
    expect(resorts.body.resorts.every((r) => r.lift_count > 0 && typeof r.snow.base_depth_inches === 'number')).toBe(true);
    expect(resorts.body.resorts.find((r) => r.id === 'snoqualmie-central')).toMatchObject({ lift_count: 3 });

    const before = await request(app).get('/api/v1/admin/insights/snow').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(before.status).toBe(200);
    const insight = before.body.insight;
    expect(insight.resort).toMatchObject({ id: 'alpental', name: 'Alpental' });
    expect(insight.days).toHaveLength(7);
    expect(insight.days.map((d) => d.short)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(insight.conditions.map((c) => c.key)).toEqual(['powder', 'fresh', 'light', 'none', 'rain']);
    // Fresh test data has no rider wait reports, so the graph has no estimates.
    expect(insight.total_samples).toBe(0);
    expect(insight.basis).toBe('none');
    for (const day of insight.days) {
      expect(day.typical_wait_minutes).toBeNull();
      for (const condition of insight.conditions) {
        expect(day.scenarios[condition.key]).toEqual({ avg_wait_minutes: null, samples: 0, change_pct: null });
      }
    }
    expect(insight.conditions.every((c) => c.multiplier === undefined)).toBe(true);
    expect(insight.days.filter((d) => d.is_today)).toHaveLength(1);
    expect(insight.current.avg_wait_minutes).toBeNull();
    expect(insight.current.samples).toBe(0);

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
      demand_multiplier: 1,
    });
    expect(refreshed.body.snow.fetched_at).toBeTruthy();
    expect(refreshed.body.snow.forecast).toHaveLength(2);
    expect(refreshed.body.insight.current.scenario_key).toBe('light');
    expect(refreshed.body.insight.snow.source).toBe('open-meteo');

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.status).toBe(200);
    const alpen = board.body.resorts[0];
    expect(alpen.snow.source).toBe('open-meteo');
    expect(alpen.snow.forecast).toHaveLength(2);
    const forecastLift = alpen.lifts.find((lift) => lift.id === 'st-bernard');
    expect(forecastLift.state.data_mode).toBe('predictive_forecast');
    // No rider wait reports yet, so the snow effect is not measured and is 0.
    expect(forecastLift.state.forecast.snow_multiplier).toBe(1);
    expect(forecastLift.state.forecast.snow_impact_minutes).toBe(0);
    expect(forecastLift.state.forecast.snow_basis).toBe('none');
    expect(forecastLift.state.forecast.snow_samples).toBe(0);
    expect(forecastLift.state.forecast.wait_minutes).toBe(forecastLift.state.forecast.wait_without_snow_minutes);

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

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'test-ridge' });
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
    // No rider wait reports exist at this mountain, so snow does not change
    // the forecast yet. Target 10 + closed overflow 20 * (900/1800) * 0.65 = 16.5 → 17.
    expect(express.state.displayed_wait_minutes).toBe(17);
    expect(express.state.data_mode).toBe('predictive_forecast');
    expect(express.state.forecast).toMatchObject({
      wait_minutes: 17,
      wait_without_snow_minutes: 17,
      snow_impact_minutes: 0,
      snow_basis: 'none',
      snow_samples: 0,
    });
    expect(express.state.forecast.snow_multiplier).toBe(1);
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

    // Lift edit, including a moved map zone.
    const movedQueueZone = square(-120.5008, 47.4952);
    const edited = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express')
      .set(auth(superToken))
      .send({
        snowboard_friendly: false,
        traverse_warning: 'New flat exit',
        uphill_capacity_per_hour: 2000,
        queue_entry_geofence: movedQueueZone,
      });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ snowboard_friendly: false, traverse_warning: 'New flat exit', uphill_capacity_per_hour: 2000 });
    expect(edited.body.queue_entry_geofence).toEqual(movedQueueZone);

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

    // Resort edits and a widened map area save normally.
    const widened = await request(app)
      .put('/api/v1/admin/resorts/test-ridge')
      .set(auth(superToken))
      .send({
        region: 'New Range, WA',
        pass_tier: 'mega_pass',
        base_elevation_ft: 4200,
        summit_elevation_ft: 6100,
        perimeter_polygon: square(-120.5, 47.5, 0.02, 0.02),
      });
    expect(widened.status).toBe(200);
    expect(widened.body.resort).toMatchObject({
      region: 'New Range, WA', pass_tier: 'mega_pass', base_elevation_ft: 4200, summit_elevation_ft: 6100,
    });
    expect(widened.body.resort.perimeter_polygon.coordinates[0]).toHaveLength(5);
  });

  it('adds a mountain from a name and place with automation, and adds lifts from a name', async () => {
    expect((await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(operatorToken)).send({ name: 'Nope' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ location: 'Crystal Mountain, WA' })).status).toBe(400);

    const callsBefore = geocodeFetch.calls.length;
    const added = await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ name: 'Crystal Ridge', location: 'Crystal Mountain, WA' });
    expect(added.status).toBe(201);
    expect(geocodeFetch.calls.length).toBe(callsBefore + 1);
    expect(geocodeFetch.calls[callsBefore]).toContain('Crystal');
    const detail = added.body;
    expect(detail.resort).toMatchObject({
      id: 'crystal-ridge', name: 'Crystal Ridge', region: 'Washington, US', timezone: 'America/Los_Angeles',
      pass_tier: 'independent', base_elevation_ft: 4396, summit_elevation_ft: 5796,
    });
    expect(detail.resort.perimeter_polygon.type).toBe('Polygon');
    expect(detail.lifts).toHaveLength(1);
    const starter = detail.lifts[0];
    expect(starter).toMatchObject({
      name: 'Crystal Ridge Express', lift_type: 'high_speed_quad', status: 'closed', declared_status: 'closed', active_runs_count: 0,
    });
    expect(starter.curves).toHaveLength(72);
    expect(starter.curves.every((curve) => curve.powder_day_multiplier === 1)).toBe(true);
    for (const key of ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence']) {
      expect(starter[key].type).toBe('Polygon');
    }
    expect(starter.state.forecast.snow_basis).toBe('none');
    expect(detail.setup).toMatchObject({ geocoded: true, snow_refresh: 'started', latitude: 46.9282, longitude: -121.5045 });
    await waitForResortSetupTasks();
    const detailAfterSnow = await request(app).get('/api/v1/admin/resorts/crystal-ridge').set(auth(superToken));
    expect(detailAfterSnow.body.snow.source).toBe('open-meteo');
    expect(detailAfterSnow.body.snow.new_snow_24h_inches).toBe(1);

    // The new mountain is on the board. Its lift is closed, so there is no
    // average wait (not 0 minutes) and it is not a best pick.
    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'crystal-ridge' });
    expect(board.status).toBe(200);
    expect(board.body.resorts[0].summary).toMatchObject({
      open_lifts_count: 0, total_lifts_count: 1, avg_wait_minutes: null, avg_predicted_wait_minutes: null,
    });
    expect(board.body.resorts[0].is_best_pick).toBe(false);
    expect(board.body.best_pick_resort_id).toBeNull();

    // Duplicate is rejected, and geocoding is skipped when coordinates are given.
    expect((await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ name: 'Crystal Ridge', location: 'Crystal Mountain, WA' })).status).toBe(409);
    const callsBeforeCoords = geocodeFetch.calls.length;
    const withCoords = await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ name: 'Second Hill', coordinates: '47.1, -121.2' });
    expect(withCoords.status).toBe(201);
    expect(geocodeFetch.calls.length).toBe(callsBeforeCoords);
    expect(withCoords.body.setup.geocoded).toBe(false);
    expect(withCoords.body.setup.latitude).toBeCloseTo(47.1, 4);
    expect(withCoords.body.setup.snow_refresh).toBe('started');
    await waitForResortSetupTasks();

    // A super admin can delete a mountain. Its lifts leave the admin list and the board.
    const deletedResort = await request(app).delete('/api/v1/admin/resorts/second-hill').set(auth(superToken));
    expect(deletedResort.status).toBe(200);
    expect((await request(app).get('/api/v1/admin/resorts/second-hill').set(auth(superToken))).status).toBe(404);
    const boardAfterDelete = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'second-hill' });
    expect(boardAfterDelete.body.resorts).toHaveLength(0);
    expect((await request(app).delete('/api/v1/admin/resorts/second-hill').set(auth(operatorToken))).status).toBe(403);

    // Failed lookups and bad coordinates give clear errors.
    const missingPlace = await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ name: 'Nowhere Peak', location: 'Nowhere Land' });
    expect(missingPlace.status).toBe(400);
    expect(missingPlace.body.error).toMatch(/Could not find/i);
    expect((await request(app).post('/api/v1/admin/resorts/quick-add').set(auth(superToken)).send({ name: 'Bad Coords', coordinates: 'abc' })).status).toBe(400);

    // Add lifts with only a name. Type, capacity, status, zones, and curves come from automation.
    const sixPack = await request(app).post('/api/v1/admin/resorts/crystal-ridge/lifts/quick-add').set(auth(superToken)).send({ name: 'Summit Six Pack', status: 'open' });
    expect(sixPack.status).toBe(201);
    expect(sixPack.body).toMatchObject({
      name: 'Summit Six Pack', lift_type: 'six_pack', status: 'open', uphill_capacity_per_hour: 3000, vertical_feet: 1400,
    });
    expect(sixPack.body.active_runs_count).toBe(4);
    expect(sixPack.body.curves).toHaveLength(72);
    for (const key of ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence']) {
      expect(sixPack.body[key].type).toBe('Polygon');
    }
    const carpet = await request(app).post('/api/v1/admin/resorts/crystal-ridge/lifts/quick-add').set(auth(superToken)).send({ name: 'Magic Carpet' });
    expect(carpet.status).toBe(201);
    expect(carpet.body).toMatchObject({ lift_type: 'magic_carpet', status: 'closed', active_runs_count: 0, uphill_capacity_per_hour: 700 });
    expect(carpet.body.curves).toHaveLength(72);
    expect((await request(app).post('/api/v1/admin/resorts/crystal-ridge/lifts/quick-add').set(auth(superToken)).send({ name: '' })).status).toBe(400);
    expect((await request(app).post('/api/v1/admin/resorts/crystal-ridge/lifts/quick-add').set(auth(operatorToken)).send({ name: 'No Access' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/crystal-ridge/lifts/quick-add').set(auth(superToken)).send({ name: 'Magic Carpet' })).status).toBe(409);

    // With one open lift the board now shows an average wait again.
    const openBoard = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'crystal-ridge' });
    expect(openBoard.body.resorts[0].summary.open_lifts_count).toBe(1);
    expect(typeof openBoard.body.resorts[0].summary.avg_wait_minutes).toBe('number');
  });

  it('returns a new mountain quickly without waiting for a slow snow service', async () => {
    let releaseSnow;
    const gate = new Promise((resolve) => { releaseSnow = resolve; });
    const slowSnowFetch = async () => {
      await gate;
      throw new Error('weather service is slow');
    };
    const local = await createFixture({ snowFetch: slowSnowFetch, geocodeFetch: makeGeocodeFetch() });
    try {
      const token = await loginAs(local.app, SEED_ACCOUNTS.superAdmin);
      const startedAt = Date.now();
      const response = await request(local.app)
        .post('/api/v1/admin/resorts/quick-add')
        .set(auth(token))
        .send({ name: 'Fast Peak', location: 'Crystal Mountain, WA' });
      const elapsedMs = Date.now() - startedAt;
      expect(response.status).toBe(201);
      expect(elapsedMs).toBeLessThan(1500);
      expect(response.body.lifts).toHaveLength(1);
      expect(response.body.setup.snow_refresh).toBe('started');
      expect(response.body.snow.source).not.toBe('open-meteo');
      releaseSnow();
      await waitForResortSetupTasks();
      const after = await request(local.app).get('/api/v1/admin/resorts/fast-peak').set(auth(token));
      expect(after.status).toBe(200);
      expect(after.body.lifts).toHaveLength(1);
    } finally {
      releaseSnow();
      await waitForResortSetupTasks();
      await local.close();
    }
  });

  it('measures the snow effect on forecasts and insights from real rider wait reports', async () => {
    const now = new Date();
    const snowRow = await get(db, "SELECT * FROM snow_conditions WHERE resort_id = 'alpental' ORDER BY recorded_date DESC LIMIT 1");
    expect(snowRow).toBeTruthy();
    const today = snowRow.recorded_date;
    const yesterdayDate = new Date(`${today}T12:00:00Z`);
    yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
    const yesterday = yesterdayDate.toISOString().slice(0, 10);
    const instantForLocalDate = (dateString) => {
      for (let hour = 0; hour < 24; hour += 1) {
        const candidate = new Date(`${dateString}T${String(hour).padStart(2, '0')}:30:00.000Z`);
        if (getLocalParts('America/Los_Angeles', candidate).dateString === dateString) return candidate;
      }
      throw new Error(`No UTC instant found for ${dateString}`);
    };
    await run(
      db,
      `INSERT INTO snow_conditions (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph, demand_multiplier, created_at, source, fetched_at)
       VALUES (?, 'alpental', ?, 0, 45, 'Packed powder', 5, 1, ?, 'open-meteo', ?)`,
      uuid(), yesterday, now.toISOString(), now.toISOString()
    );
    const insertObservation = (at, seconds) => run(
      db,
      `INSERT INTO anonymized_queue_observations (observation_id, lift_id, observed_at_utc, wait_seconds, source, is_offline_backfill)
       VALUES (?, 'st-bernard', ?, ?, 'passive_geofence', 0)`,
      uuid(), at.toISOString(), seconds
    );
    // Dry day: 6 minutes. Today (light snow): 9 minutes. Measured multiplier is 1.5.
    const dryAt = instantForLocalDate(yesterday);
    const todayAt = instantForLocalDate(today);
    for (let i = 0; i < 3; i += 1) {
      await insertObservation(new Date(dryAt.getTime() - i * 60_000), 360);
      await insertObservation(new Date(todayAt.getTime() - i * 60_000), 540);
    }
    await recalculateResortWaitStates(db, 'alpental', { now });

    const state = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'st-bernard'");
    expect(state.snow_basis).toBe('measured');
    expect(state.snow_samples).toBe(6);
    expect(state.snow_multiplier).toBeCloseTo(1.5, 4);
    expect(state.forecast_wait_minutes).toBeGreaterThan(state.forecast_without_snow_minutes);
    const impact = Number(state.forecast_wait_minutes) - Number(state.forecast_without_snow_minutes);
    const baseWait = Number(state.forecast_without_snow_minutes);
    expect(impact).toBe(Math.round(baseWait * 0.5));

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    const bernard = board.body.resorts[0].lifts.find((lift) => lift.id === 'st-bernard');
    expect(bernard.state.forecast).toMatchObject({ snow_basis: 'measured', snow_samples: 6, snow_multiplier: 1.5 });
    expect(bernard.state.forecast.snow_impact_minutes).toBeGreaterThan(0);

    const insightRes = await request(app).get('/api/v1/admin/insights/snow').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(insightRes.status).toBe(200);
    const insight = insightRes.body.insight;
    expect(insight.total_samples).toBeGreaterThanOrEqual(6);
    expect(insight.basis).toBe('measured');
    expect(insight.bands.none).toMatchObject({ samples: 3, avg_wait_minutes: 6 });
    expect(insight.bands.light).toMatchObject({ samples: 3, avg_wait_minutes: 9, multiplier: 1.5, basis: 'measured' });
    expect(insight.current).toMatchObject({ scenario_key: 'light', basis: 'measured', multiplier: 1.5, avg_wait_minutes: 9, samples: 3, change_pct: 50 });
    const todayRow = insight.days.find((day) => day.is_today);
    expect(todayRow.scenarios.light).toMatchObject({ avg_wait_minutes: 9, samples: 3 });
    expect(insight.forecast.length).toBeGreaterThan(0);
  });
});
