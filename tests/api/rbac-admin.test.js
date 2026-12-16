import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs, square } from './helpers.js';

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

describe('RBAC, admin resort lifecycle, forecasts, and B2B analytics', () => {
  let fixture;
  let { db, app } = {};
  let superToken;
  let operatorToken;

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    operatorToken = await loginAs(app, SEED_ACCOUNTS.alpentalOperator);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('rejects unauthenticated access and invalid credentials', async () => {
    expect((await request(app).get('/api/v1/admin/resorts')).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/resorts').send({})).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/telemetry/health')).status).toBe(401);
    expect((await request(app).get('/api/v1/b2b/resorts')).status).toBe(401);
    expect((await request(app).get('/api/v1/b2b/overview')).status).toBe(401);
    const badLogin = await request(app).post('/api/v1/auth/login').send({ email: SEED_ACCOUNTS.superAdmin.email, password: 'wrong-password' });
    expect(badLogin.status).toBe(401);
    const noBody = await request(app).post('/api/v1/auth/login').send({});
    expect(noBody.status).toBe(400);
  });

  it('scopes resort operators to their assigned resort across admin and B2B routes', async () => {
    const list = await request(app).get('/api/v1/admin/resorts').set(auth(operatorToken));
    expect(list.status).toBe(200);
    expect(list.body.role).toBe('resort_operator');
    expect(list.body.resorts.map((r) => r.id)).toEqual(['alpental']);

    const own = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(operatorToken));
    expect(own.status).toBe(200);
    expect(own.body.resort.id).toBe('alpental');

    const other = await request(app).get('/api/v1/admin/resorts/snoqualmie-west').set(auth(operatorToken));
    expect(other.status).toBe(403);
    expect((await request(app).put('/api/v1/admin/resorts/snoqualmie-west/snow').set(auth(operatorToken)).send({ wind_mph: 3 })).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/lifts/julies').set(auth(operatorToken))).status).toBe(404); // no GET lift detail route
    expect((await request(app).post('/api/v1/admin/lifts/julies/status').set(auth(operatorToken)).send({ status: 'closed' })).status).toBe(403);

    // Operator-level restrictions.
    expect((await request(app).post('/api/v1/admin/resorts').set(auth(operatorToken)).send({ name: 'Nope' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/bulk-import').set(auth(operatorToken)).send(testBundle())).status).toBe(403);
    expect((await request(app).delete('/api/v1/admin/resorts/alpental').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/users').set(auth(operatorToken)).send({ email: 'x@y.z', password: 'password123' })).status).toBe(403);

    // Telemetry scope.
    expect((await request(app).get('/api/v1/admin/telemetry/health').set(auth(operatorToken))).status).toBe(200);
    expect((await request(app).get('/api/v1/admin/telemetry/health').query({ resort_id: 'snoqualmie-west' }).set(auth(operatorToken))).status).toBe(403);

    // B2B scope.
    const b2bList = await request(app).get('/api/v1/b2b/resorts').set(auth(operatorToken));
    expect(b2bList.status).toBe(200);
    expect(b2bList.body.resorts.map((r) => r.id)).toEqual(['alpental']);
    const b2bOwn = await request(app).get('/api/v1/b2b/overview').set(auth(operatorToken));
    expect(b2bOwn.status).toBe(200);
    expect(b2bOwn.body.resort.id).toBe('alpental');
    const b2bDefault = await request(app).get('/api/v1/b2b/overview').query({ resort_id: 'alpental' }).set(auth(operatorToken));
    expect(b2bDefault.status).toBe(200);
    const b2bOther = await request(app).get('/api/v1/b2b/overview').query({ resort_id: 'snoqualmie-west' }).set(auth(operatorToken));
    expect(b2bOther.status).toBe(403);
  });

  it('serves full B2B analytics for super admins (heatmap, staffing alerts, grooming, lodge surge)', async () => {
    const resorts = await request(app).get('/api/v1/admin/resorts').set(auth(superToken));
    expect(resorts.status).toBe(200);
    expect(resorts.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-west']);
    expect(resorts.body.resorts.every((r) => r.lift_count === 5 && typeof r.snow.base_depth_inches === 'number')).toBe(true);

    const response = await request(app).get('/api/v1/b2b/overview').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(response.status).toBe(200);
    const body = response.body;
    expect(body.resort).toMatchObject({ id: 'alpental', name: 'Alpental', timezone: 'America/Los_Angeles' });
    expect(body.heatmap.hours).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(body.heatmap.lifts).toHaveLength(5);
    expect(body.heatmap.hour_averages).toHaveLength(10);
    expect(body.operating_summary).toMatchObject({
      open_lifts_count: 4, total_lifts_count: 5,
      staffing_alert_count: body.staffing_alerts.length,
    });
    for (const lift of body.heatmap.lifts) {
      expect(lift.cells).toHaveLength(10);
      expect(lift.current.displayed_wait_minutes).toBeGreaterThanOrEqual(0);
      expect(lift.current.utilization_pct).toBeGreaterThanOrEqual(0);
      for (const cell of lift.cells) {
        expect(cell.predicted_wait_minutes).toBeGreaterThanOrEqual(0);
        expect(cell.utilization_pct).toBeGreaterThanOrEqual(0);
        expect(cell.utilization_pct).toBeLessThanOrEqual(130);
        expect(cell.queue_riders_estimate).toBeGreaterThanOrEqual(0);
        if (lift.lift_id === 'sessel') {
          expect(lift.status).toBe('closed');
          expect(cell.is_open).toBe(false);
          expect(cell.predicted_wait_minutes).toBe(0);
        }
      }
    }
    expect(Array.isArray(body.staffing_alerts)).toBe(true);
    for (const alert of body.staffing_alerts) {
      expect(alert.queue_wait_minutes).toBeGreaterThanOrEqual(15);
      expect(alert.signals.length).toBeGreaterThan(0);
      expect(['warning', 'critical']).toContain(alert.severity);
      expect(alert.recommended_action).toBeTruthy();
    }
    expect(body.grooming_priority.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < body.grooming_priority.length; i += 1) {
      expect(body.grooming_priority[i - 1].priority_index).toBeGreaterThanOrEqual(body.grooming_priority[i].priority_index);
    }
    expect(body.grooming_priority[0]).toEqual(expect.objectContaining({
      priority_index: expect.any(Number), estimated_hourly_riders: expect.any(Number), recommended_grooming_hours: expect.any(Number),
    }));
    expect(body.lodge_surge.window).toBe('11:00–14:00');
    expect(body.lodge_surge.hourly.map((h) => h.hour)).toEqual([11, 12, 13, 14]);
    expect(['normal', 'elevated', 'high']).toContain(body.lodge_surge.level);
    expect(body.lodge_surge.surge_probability_pct).toBeGreaterThanOrEqual(15);
    expect(body.lodge_surge.surge_probability_pct).toBeLessThanOrEqual(96);
    expect(body.lodge_surge.message).toBeTruthy();
  });

  it('imports a Resort Configuration JSON bundle with default curves and geofences', async () => {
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

    // Another resort operator cannot read or mutate the new resort.
    expect((await request(app).get('/api/v1/admin/resorts/test-ridge').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/test-ridge/lifts').set(auth(operatorToken)).send({})).status).toBe(403);
  });

  it('saves curves, computes closure overflow, edits lift status, creates/deletes a lift, and updates snow', async () => {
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

    const generated = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express/curves')
      .set(auth(superToken))
      .send({ curves: fullCurves(10) });
    expect(generated.status).toBe(200);
    const defaultGen = await request(app)
      .put('/api/v1/admin/lifts/test-ridge-express/curves')
      .set(auth(superToken))
      .send({ generate_default: true });
    expect(defaultGen.status).toBe(200);
    expect(defaultGen.body.curves).toHaveLength(72);

    // Restore deterministic curves for the overflow check.
    await request(app).put('/api/v1/admin/lifts/test-ridge-express/curves').set(auth(superToken)).send({ curves: fullCurves(10) });
    await request(app).put('/api/v1/admin/lifts/test-ridge-quad/curves').set(auth(superToken)).send({ curves: fullCurves(20) });

    // Snow update: demand_multiplier 1 and no new snow removes powder boost, triggers recalculation.
    const snow = await request(app)
      .put('/api/v1/admin/resorts/test-ridge/snow')
      .set(auth(superToken))
      .send({ new_snow_24h_inches: 0, base_depth_inches: 66, surface_condition: 'Packed powder', wind_mph: 3, demand_multiplier: 1 });
    expect(snow.status).toBe(200);
    expect(snow.body.snow).toMatchObject({ new_snow_24h_inches: 0, demand_multiplier: 1, wind_mph: 3 });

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
    // Target baseline 10 + closed lift forecast 20 * (900/1800) * 0.65 = 10 + 6.5 = 16.5 → 17.
    expect(express.state.displayed_wait_minutes).toBe(17);
    expect(express.state.data_mode).toBe('predictive_forecast');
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

    // A newly created lift gets its default curve from the configurator helper.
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

    // Telemetry for the new resort proves zero PII columns even with no observations.
    const health = await request(app).get('/api/v1/admin/telemetry/health').query({ resort_id: 'test-ridge' }).set(auth(superToken));
    expect(health.status).toBe(200);
    expect(health.body.anonymization_audit.verified_zero_pii).toBe(true);
    expect(health.body.coverage.lifts_total).toBe(2);
  });

  it('creates, pauses, and counts ski-school QR seed tokens through admin routes and public validation', async () => {
    const created = await request(app)
      .post('/api/v1/admin/resorts/test-ridge/seed-tokens')
      .set(auth(superToken))
      .send({ group_label: 'Ridge Ski School', token_code: 'RIDGE-SCHOOL-26' });
    expect(created.status).toBe(201);
    expect(created.body.token).toMatchObject({
      token_code: 'RIDGE-SCHOOL-26', group_label: 'Ridge Ski School', is_active: true, activation_count: 0, observations_count: 0,
    });
    const tokenId = created.body.token.id;

    const duplicate = await request(app)
      .post('/api/v1/admin/resorts/test-ridge/seed-tokens')
      .set(auth(superToken))
      .send({ group_label: 'Duplicate', token_code: 'RIDGE-SCHOOL-26' });
    expect(duplicate.status).toBe(409);

    const validated = await request(app).post('/api/v1/seed-tokens/validate').send({ token_code: 'RIDGE-SCHOOL-26' });
    expect(validated.body).toMatchObject({ valid: true, activation_count: 1, resort_id: 'test-ridge' });

    const listed = await request(app).get('/api/v1/admin/resorts/test-ridge/seed-tokens').set(auth(superToken));
    expect(listed.status).toBe(200);
    expect(listed.body.tokens.find((t) => t.id === tokenId).activation_count).toBe(1);
    expect(listed.body.lifts).toHaveLength(2);
    expect(listed.body.qr_path_prefix).toBe('/?seed_token=');

    const paused = await request(app).put(`/api/v1/admin/seed-tokens/${tokenId}`).set(auth(superToken)).send({ is_active: false });
    expect(paused.status).toBe(200);
    expect(paused.body.token.is_active).toBe(false);
    const rejected = await request(app).post('/api/v1/seed-tokens/validate').send({ token_code: 'RIDGE-SCHOOL-26' });
    expect(rejected.body.valid).toBe(false);

    const deleted = await request(app).delete(`/api/v1/admin/seed-tokens/${tokenId}`).set(auth(superToken));
    expect(deleted.status).toBe(200);

    // Manual feed test returns a clear non-ok message without making an external request.
    const feedTest = await request(app).post('/api/v1/admin/resorts/test-ridge/feed/test').set(auth(superToken)).send({});
    expect(feedTest.status).toBe(200);
    expect(feedTest.body.ok).toBe(false);
    expect(feedTest.body.error || feedTest.body.summary || feedTest.body.message).toBeTruthy();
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
    // The failed bulk import transaction leaves no partial resort behind.
    const rolledBack = await request(app).get('/api/v1/admin/resorts/bad-zone').set(auth(superToken));
    expect(rolledBack.status).toBe(404);

    // Shrinking a perimeter so existing lift zones fall outside is rejected.
    const shrink = await request(app)
      .put('/api/v1/admin/resorts/test-ridge')
      .set(auth(superToken))
      .send({ perimeter_polygon: square(-120.7, 47.6, 0.001, 0.001) });
    expect(shrink.status).toBe(400);
    expect(shrink.body.error).toMatch(/inside the resort perimeter/i);
  });
});
