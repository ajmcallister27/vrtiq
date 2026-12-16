import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get, run } from '../../backend/server/lib/db.js';
import { seedAdminAnalytics } from '../../backend/server/lib/analyticsSeed.js';
import { persistedPiiColumnsCheck } from '../../backend/server/lib/privacy.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';

describe('admin analytics: app use, prediction accuracy, live lift riders, outliers', () => {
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

  it('requires admin auth and scopes analytics and lift activity by resort', async () => {
    expect((await request(app).get('/api/v1/admin/analytics')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/lifts/armstrong-express/activity')).status).toBe(401);

    const own = await request(app).get('/api/v1/admin/analytics').set(auth(operatorToken));
    expect(own.status).toBe(200);
    expect(own.body.resort.id).toBe('alpental');
    expect(own.body.resorts.map((r) => r.id)).toEqual(['alpental']);
    expect((await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/lifts/julies/activity').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/lifts/armstrong-express/activity').set(auth(operatorToken))).status).toBe(200);

    const other = await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken));
    expect(other.status).toBe(200);
    expect(other.body.resort.id).toBe('snoqualmie-west');
    expect(other.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-west']);
    expect((await request(app).get('/api/v1/admin/lifts/not-a-lift/activity').set(auth(superToken))).status).toBe(404);
  });

  it('shows seeded app use, predictions, accuracy by lift, active riders, and flagged outliers', async () => {
    const response = await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(response.status).toBe(200);
    const { body } = response;
    expect(body.resort).toMatchObject({ id: 'alpental', name: 'Alpental' });
    expect(body.usage.active_now).toBeGreaterThanOrEqual(1);
    expect(body.usage.riding_now + body.usage.in_queue_now).toBeGreaterThanOrEqual(1);
    expect(body.usage.users_today).toBeGreaterThanOrEqual(1);
    expect(body.usage.users_7d).toBeGreaterThanOrEqual(body.usage.users_today);
    expect(body.usage.days).toHaveLength(7);
    for (const day of body.usage.days) {
      expect(day).toEqual(expect.objectContaining({
        date: expect.any(String), label: expect.any(String), users: expect.any(Number), predictions: expect.any(Number),
      }));
    }
    expect(body.predictions.last_7d).toBeGreaterThan(0);
    expect(body.predictions.evaluated).toBeGreaterThan(0);
    expect(body.predictions.avg_error_minutes).toBeGreaterThanOrEqual(0);
    expect(body.predictions.within_3_min_pct).toBeGreaterThan(0);
    expect(body.reports.last_7d).toBeGreaterThan(0);

    expect(body.lifts).toHaveLength(5);
    const armstrong = body.lifts.find((lift) => lift.id === 'armstrong-express');
    expect(armstrong.accuracy.evaluated).toBeGreaterThan(0);
    expect(armstrong.predictions_7d).toBeGreaterThan(0);
    expect(armstrong.active_users.total).toBeGreaterThanOrEqual(1);
    expect(armstrong.active_users.riding).toBeGreaterThanOrEqual(1);
    expect(armstrong.outliers_7d).toBeGreaterThanOrEqual(1);
    const closedLift = body.lifts.find((lift) => lift.id === 'sessel');
    expect(closedLift.status).toBe('closed');
    expect(closedLift.active_users.total).toBe(0);

    expect(body.outliers.count).toBeGreaterThanOrEqual(2);
    const veryLong = body.outliers.items.find((item) => item.flag === 'very_long_wait');
    expect(veryLong).toBeTruthy();
    expect(veryLong.wait_minutes).toBeGreaterThanOrEqual(45);
    expect(veryLong.lift_name).toBeTruthy();
    expect(veryLong.predicted_wait_minutes).toEqual(expect.any(Number));
    const farAbove = body.outliers.items.find((item) => item.flag === 'far_above_prediction');
    expect(farAbove).toBeTruthy();

    const activity = await request(app).get('/api/v1/admin/lifts/armstrong-express/activity').set(auth(superToken));
    expect(activity.status).toBe(200);
    expect(activity.body.lift).toMatchObject({ id: 'armstrong-express', name: 'Armstrong Express', resort_id: 'alpental', resort_name: 'Alpental' });
    expect(activity.body.current_users.total).toBeGreaterThanOrEqual(1);
    const rider = activity.body.current_users.people.find((person) => person.state === 'riding');
    expect(rider).toBeTruthy();
    expect(rider.label).toMatch(/^App user \d+$/);
    expect(rider.wait_minutes).toBeGreaterThan(0);
    expect(rider.outlier).toBe(false);
    expect(activity.body.accuracy.evaluated).toBeGreaterThan(0);
    expect(activity.body.recent_waits.length).toBeGreaterThan(0);

    // No raw visitor keys, hashes, or internal source names reach the admin payloads.
    const serialized = JSON.stringify(body) + JSON.stringify(activity.body);
    expect(serialized).not.toContain('visitor_hash');
    expect(serialized).not.toContain('visitor_key');
    expect(serialized).not.toContain('passive_geofence');
    expect(serialized).not.toContain('rfid_scan');
  });

  it('tracks new app users and live lift riders from presence heartbeats', async () => {
    const before = (await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken))).body;
    const browserKey = 'test-visitor-key-0001';
    const riderKey = 'test-visitor-key-0002';

    const browse = await request(app).post('/api/v1/app/presence').send({
      visitor_key: browserKey, resort_id: 'snoqualmie-west', state: 'browsing', mode: 'fallback',
    });
    expect(browse.status).toBe(200);
    expect(browse.body).toMatchObject({ ok: true, state: 'browsing', resort_id: 'snoqualmie-west', mode: 'fallback' });

    const afterBrowse = (await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken))).body;
    expect(afterBrowse.usage.active_now).toBe(before.usage.active_now + 1);
    expect(afterBrowse.usage.users_today).toBe(before.usage.users_today + 1);

    // Same visitor heartbeat again does not count twice.
    await request(app).post('/api/v1/app/presence').send({
      visitor_key: browserKey, resort_id: 'snoqualmie-west', state: 'browsing', mode: 'fallback',
    });
    const afterRepeat = (await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken))).body;
    expect(afterRepeat.usage.active_now).toBe(afterBrowse.usage.active_now);
    expect(afterRepeat.usage.users_today).toBe(afterBrowse.usage.users_today);

    // Second visitor waits in line, then starts riding Dodge Ridge.
    const now = Date.now();
    const queueAt = new Date(now - 7 * 60_000).toISOString();
    const loadAt = new Date(now - 30_000).toISOString();
    const inQueue = await request(app).post('/api/v1/app/presence').send({
      visitor_key: riderKey, resort_id: 'snoqualmie-west', lift_id: 'dodge-ridge',
      state: 'in_queue', queue_entered_at: queueAt, mode: 'location',
    });
    expect(inQueue.status).toBe(200);
    expect(inQueue.body).toMatchObject({ state: 'in_queue', lift_id: 'dodge-ridge' });

    let activity = await request(app).get('/api/v1/admin/lifts/dodge-ridge/activity').set(auth(superToken));
    expect(activity.status).toBe(200);
    const inLine = activity.body.current_users.people.find((person) => person.state === 'in_queue');
    expect(inLine).toBeTruthy();
    expect(inLine.label).toMatch(/^App user \d+$/);
    expect(inLine.waited_so_far_minutes).toBeGreaterThan(5);
    expect(activity.body.current_users.in_queue).toBeGreaterThanOrEqual(1);

    const riding = await request(app).post('/api/v1/app/presence').send({
      visitor_key: riderKey, resort_id: 'snoqualmie-west', lift_id: 'dodge-ridge', state: 'riding',
      queue_entered_at: queueAt, loaded_at: loadAt, wait_seconds: 450, mode: 'location',
    });
    expect(riding.status).toBe(200);
    expect(riding.body).toMatchObject({ state: 'riding', lift_id: 'dodge-ridge', wait_seconds: 450 });

    activity = await request(app).get('/api/v1/admin/lifts/dodge-ridge/activity').set(auth(superToken));
    const tester = activity.body.current_users.people.find((person) => person.state === 'riding' && person.wait_minutes === 7.5);
    expect(tester).toBeTruthy();
    expect(tester.label).toMatch(/^App user \d+$/);
    expect(tester.outlier).toBe(false);
    expect(tester.loaded_at).toBe(loadAt);
    expect(activity.body.current_users.riding).toBeGreaterThanOrEqual(2);

    // Validation.
    expect((await request(app).post('/api/v1/app/presence').send({ state: 'browsing' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').send({ visitor_key: 'short', state: 'browsing' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').send({ visitor_key: riderKey, state: 'dancing', resort_id: 'snoqualmie-west' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').send({ visitor_key: riderKey, state: 'riding' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').send({ visitor_key: riderKey, state: 'riding', lift_id: 'no-such-lift' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').send({ visitor_key: riderKey, state: 'browsing', resort_id: 'no-such-resort' })).status).toBe(400);

    // Privacy: only an opaque daily hash is stored, never the raw key.
    const rows = await all(db, 'SELECT * FROM app_presence');
    const serializedRows = JSON.stringify(rows);
    expect(serializedRows).not.toContain(browserKey);
    expect(serializedRows).not.toContain(riderKey);
    const columns = (await all(db, 'PRAGMA table_info(app_presence)')).map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(['visitor_hash', 'activity_date', 'resort_id', 'lift_id', 'state', 'updated_at']));
    for (const forbidden of ['visitor_key', 'device_id', 'user_id', 'session_id', 'ip', 'lat', 'lng']) {
      expect(columns).not.toContain(forbidden);
    }
    expect(await persistedPiiColumnsCheck(db)).toEqual([]);
  });

  it('checks new wait reports against the latest prediction and flags large and rejected outliers', async () => {
    const now = Date.now();
    const predAt = new Date(now - 10 * 60_000).toISOString();
    const predictionId = 'test-prediction-dodge-1';
    await run(
      db,
      `INSERT INTO wait_predictions (id, resort_id, lift_id, predicted_at_utc, displayed_wait_minutes, forecast_wait_minutes, predicted_arrival_wait_minutes, data_mode, confidence_score, created_at)
       VALUES (?, 'snoqualmie-west', 'dodge-ridge', ?, 9, 9, 10, 'predictive_forecast', 0.5, ?)`,
      predictionId, predAt, predAt
    );

    const observedAt = new Date(now - 4 * 60_000).toISOString();
    const report = await request(app).post('/api/v1/observations/batch').send({
      observations: [
        { lift_id: 'dodge-ridge', observed_at_utc: observedAt, wait_seconds: 660, source: 'passive_geofence' },
        { lift_id: 'dodge-ridge', observed_at_utc: new Date(now - 3 * 60_000).toISOString(), wait_seconds: 3000, source: 'passive_geofence' },
        { lift_id: 'dodge-ridge', observed_at_utc: new Date(now - 2 * 60_000).toISOString(), wait_seconds: 9000, source: 'passive_geofence' },
      ],
    });
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ queue_observations_accepted: 2, rejected: 1 });

    const observation = await get(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id = 'dodge-ridge' AND observed_at_utc = ? AND wait_seconds = 660", observedAt);
    expect(observation).toBeTruthy();
    const evaluation = await get(db, 'SELECT * FROM prediction_evaluations WHERE observation_id = ?', observation.observation_id);
    expect(evaluation).toBeTruthy();
    expect(evaluation.prediction_id).toBe(predictionId);
    expect(evaluation.predicted_wait_minutes).toBe(9);
    expect(evaluation.actual_wait_minutes).toBe(11);
    expect(evaluation.error_minutes).toBe(-2);
    expect(evaluation.abs_error_minutes).toBe(2);
    expect(evaluation.within_3_min).toBe(1);

    const activity = await request(app).get('/api/v1/admin/lifts/dodge-ridge/activity').set(auth(superToken));
    expect(activity.status).toBe(200);
    const checked = activity.body.recent_waits.find((item) => item.wait_minutes === 11);
    expect(checked).toMatchObject({ predicted_wait_minutes: 9, abs_error_minutes: 2, outlier: false });
    const flagged = activity.body.recent_waits.find((item) => item.wait_minutes === 50);
    expect(flagged).toBeTruthy();
    expect(flagged.outlier).toBe(true);
    expect(flagged.outlier_reason).toBe('very_long_wait');
    expect(activity.body.accuracy.evaluated).toBeGreaterThanOrEqual(1);
    expect(activity.body.recent_waits.some((item) => item.wait_minutes === 150)).toBe(false);

    const analytics = await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken));
    expect(analytics.status).toBe(200);
    const items = analytics.body.outliers.items;
    expect(items.some((item) => item.kind === 'wait_report' && item.lift_id === 'dodge-ridge' && item.wait_minutes === 50 && item.flag === 'very_long_wait')).toBe(true);
    expect(items.some((item) => item.kind === 'rejected_report' && item.lift_id === 'dodge-ridge' && item.flag === 'over_limit' && item.wait_minutes === 150)).toBe(true);
    const dodge = analytics.body.lifts.find((lift) => lift.id === 'dodge-ridge');
    expect(dodge.outliers_7d).toBeGreaterThanOrEqual(2);
    expect(dodge.accuracy.evaluated).toBeGreaterThanOrEqual(1);
    expect(dodge.accuracy.within_3_min_pct).toBeGreaterThan(0);
  });

  it('seeds demo history for closed lifts without adding live riders to them', async () => {
    await run(db, "UPDATE lifts SET status = 'closed'");
    await run(db, 'DELETE FROM prediction_evaluations');
    await run(db, 'DELETE FROM wait_predictions');
    await run(db, 'DELETE FROM app_presence');

    const result = await seedAdminAnalytics(db, { now: new Date() });
    expect(result.seeded).toBe(true);
    expect(result.statements).toBeGreaterThan(0);
    const predictions = await get(db, 'SELECT COUNT(*) AS count FROM wait_predictions');
    expect(Number(predictions.count)).toBeGreaterThan(0);
    const liveRiders = await get(db, "SELECT COUNT(*) AS count FROM app_presence WHERE state IN ('riding', 'in_queue')");
    expect(Number(liveRiders.count)).toBe(0);
    expect((await seedAdminAnalytics(db, { now: new Date() })).seeded).toBe(false);
  });
});
