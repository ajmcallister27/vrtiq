import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get, run } from '../../backend/server/lib/db.js';
import { persistedPiiColumnsCheck } from '../../backend/server/lib/privacy.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs, getAppToken, appAccess } from './helpers.js';

describe('admin analytics: app use, prediction accuracy, live lift riders, outliers', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let superToken;
  let operatorToken;

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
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
    expect(other.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-central', 'snoqualmie-west']);
    expect((await request(app).get('/api/v1/admin/lifts/not-a-lift/activity').set(auth(superToken))).status).toBe(404);
  });

  it('starts with no demo analytics data and counts only real app activity', async () => {
    // Startup seeds no demo analytics, waits, or presence rows.
    expect(Number((await get(db, 'SELECT COUNT(*) AS count FROM app_presence')).count)).toBe(0);
    expect(Number((await get(db, 'SELECT COUNT(*) AS count FROM anonymized_queue_observations')).count)).toBe(0);
    expect(Number((await get(db, 'SELECT COUNT(*) AS count FROM downhill_arrivals')).count)).toBe(0);
    expect(Number((await get(db, 'SELECT COUNT(*) AS count FROM prediction_evaluations')).count)).toBe(0);
    expect(Number((await get(db, "SELECT COUNT(*) AS count FROM wait_predictions WHERE id LIKE 'seed-%'")).count)).toBe(0);

    // Forecast snapshots exist only for open lifts. Closed and held lifts get none.
    const seededPredictions = await all(db, 'SELECT wp.lift_id, l.status FROM wait_predictions wp JOIN lifts l ON l.id = wp.lift_id');
    expect(seededPredictions.length).toBeGreaterThan(0);
    expect(seededPredictions.every((row) => row.status === 'open')).toBe(true);
    expect(Number((await get(db, "SELECT COUNT(*) AS count FROM wait_predictions WHERE lift_id IN ('sessel', 'wildside', 'little-thunder')")).count)).toBe(0);

    const initial = await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(initial.status).toBe(200);
    expect(initial.body.usage).toMatchObject({ active_now: 0, riding_now: 0, in_queue_now: 0, users_today: 0, users_7d: 0 });
    expect(initial.body.outliers).toEqual({ count: 0, items: [] });
    expect(initial.body.predictions.evaluated).toBe(0);
    expect(initial.body.predictions.avg_error_minutes).toBeNull();
    expect(initial.body.reports.last_7d).toBe(0);
    // Forecast snapshots come from the live forecast engine, not demo data.
    expect(initial.body.predictions.today).toBeGreaterThan(0);
    expect(initial.body.lifts).toHaveLength(5);
    expect(initial.body.lifts.reduce((sum, lift) => sum + lift.predictions_today, 0)).toBe(initial.body.predictions.today);
    for (const lift of initial.body.lifts) {
      expect(lift.motion.state).toBe('unknown');
      expect(lift.auto_status).toBe(false);
      expect(lift.active_users.total).toBe(0);
      expect(lift.accuracy.evaluated).toBe(0);
      expect(lift.outliers_7d).toBe(0);
      if (lift.status === 'open') {
        expect(lift.predictions_today).toBeGreaterThanOrEqual(1);
      } else {
        expect(lift.predictions_today).toBe(0);
        expect(lift.predictions_7d).toBe(0);
      }
    }

    // Real heartbeats create app-use counts and live riders.
    const browserKey = 'test-visitor-key-0001';
    const riderKey = 'test-visitor-key-0002';
    const browse = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: browserKey, resort_id: 'snoqualmie-west', state: 'browsing', mode: 'fallback',
    });
    expect(browse.status).toBe(200);
    expect(browse.body).toMatchObject({ ok: true, state: 'browsing', resort_id: 'snoqualmie-west', mode: 'fallback' });

    const afterBrowse = (await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken))).body;
    expect(afterBrowse.usage.active_now).toBe(1);
    expect(afterBrowse.usage.users_today).toBe(1);
    expect(afterBrowse.usage.days).toHaveLength(7);
    for (const day of afterBrowse.usage.days) {
      expect(day).toEqual(expect.objectContaining({
        date: expect.any(String), label: expect.any(String), users: expect.any(Number), predictions: expect.any(Number),
      }));
    }

    // Same visitor heartbeat again does not count twice.
    await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: browserKey, resort_id: 'snoqualmie-west', state: 'browsing', mode: 'fallback',
    });
    const afterRepeat = (await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'snoqualmie-west' }).set(auth(superToken))).body;
    expect(afterRepeat.usage.active_now).toBe(1);
    expect(afterRepeat.usage.users_today).toBe(1);

    // Second visitor waits in line, then starts riding Dodge Ridge.
    const now = Date.now();
    const queueAt = new Date(now - 7 * 60_000).toISOString();
    const loadAt = new Date(now - 30_000).toISOString();
    const inQueue = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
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
    expect(activity.body.current_users.in_queue).toBe(1);

    const riding = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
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
    expect(activity.body.current_users.riding).toBe(1);

    // Unload: the riding -> skiing transition stores one anonymous ride duration.
    const unload = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: riderKey, resort_id: 'snoqualmie-west', state: 'skiing', mode: 'location',
    });
    expect(unload.status).toBe(200);
    expect(unload.body).toMatchObject({ state: 'skiing' });
    const rideRows = await all(db, "SELECT * FROM lift_ride_observations WHERE lift_id = 'dodge-ridge'");
    expect(rideRows).toHaveLength(1);
    expect(rideRows[0].ride_seconds).toBeGreaterThanOrEqual(30);
    expect(rideRows[0].ride_seconds).toBeLessThan(120);
    expect(unload.body.recorded_ride_seconds).toBe(rideRows[0].ride_seconds);
    expect(JSON.stringify(rideRows)).not.toContain(riderKey);
    const rideBoard = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'snoqualmie-west' });
    expect(rideBoard.status).toBe(200);
    const dodgeCard = rideBoard.body.resorts[0].lifts.find((lift) => lift.id === 'dodge-ridge');
    expect(dodgeCard.ride_time).toMatchObject({
      official_minutes: 8.3,
      current_minutes: Math.round((rideRows[0].ride_seconds / 60) * 10) / 10,
      sample_count: 1,
      basis: 'median',
    });

    // A ride longer than an hour is ignored as an outlier.
    const oldLoadAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: riderKey, resort_id: 'snoqualmie-west', lift_id: 'dodge-ridge', state: 'riding',
      loaded_at: oldLoadAt, mode: 'location',
    });
    const tooLong = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: riderKey, resort_id: 'snoqualmie-west', state: 'skiing', mode: 'location',
    });
    expect(tooLong.status).toBe(200);
    expect(tooLong.body.recorded_ride_seconds).toBeNull();
    expect(Number((await get(db, "SELECT COUNT(*) AS count FROM lift_ride_observations WHERE lift_id = 'dodge-ridge'")).count)).toBe(1);

    // Validation.
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ state: 'browsing' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ visitor_key: 'short', state: 'browsing' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ visitor_key: riderKey, state: 'dancing', resort_id: 'snoqualmie-west' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ visitor_key: riderKey, state: 'riding' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ visitor_key: riderKey, state: 'riding', lift_id: 'no-such-lift' })).status).toBe(400);
    expect((await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({ visitor_key: riderKey, state: 'browsing', resort_id: 'no-such-resort' })).status).toBe(400);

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
    const report = await request(app).post('/api/v1/observations/batch').set(appAccess(appToken)).send({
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
    expect(analytics.body.predictions.evaluated).toBeGreaterThanOrEqual(1);
    expect(analytics.body.predictions.avg_error_minutes).toBeGreaterThanOrEqual(0);
    expect(analytics.body.reports.last_7d).toBeGreaterThanOrEqual(2);
    const items = analytics.body.outliers.items;
    expect(items.some((item) => item.kind === 'wait_report' && item.lift_id === 'dodge-ridge' && item.wait_minutes === 50 && item.flag === 'very_long_wait')).toBe(true);
    expect(items.some((item) => item.kind === 'rejected_report' && item.lift_id === 'dodge-ridge' && item.flag === 'over_limit' && item.wait_minutes === 150)).toBe(true);
    const dodge = analytics.body.lifts.find((lift) => lift.id === 'dodge-ridge');
    expect(dodge.outliers_7d).toBeGreaterThanOrEqual(2);
    expect(dodge.accuracy.evaluated).toBeGreaterThanOrEqual(1);
    expect(dodge.accuracy.within_3_min_pct).toBeGreaterThan(0);

    // No raw visitor keys, hashes, or internal source names reach the admin payloads.
    const serialized = JSON.stringify(analytics.body) + JSON.stringify(activity.body);
    expect(serialized).not.toContain('visitor_hash');
    expect(serialized).not.toContain('visitor_key');
    expect(serialized).not.toContain('passive_geofence');
    expect(serialized).not.toContain('rfid_scan');
  });

  it('records wait predictions only while a lift is open, not on hold or closed', async () => {
    const liftId = 'chair-2';
    const countForLift = async () => Number((await get(db, 'SELECT COUNT(*) AS count FROM wait_predictions WHERE lift_id = ?', liftId)).count);

    // The fresh seed recorded one forecast snapshot for this open lift.
    expect(await countForLift()).toBe(1);
    await run(db, 'UPDATE wait_predictions SET predicted_at_utc = ? WHERE lift_id = ?', new Date(Date.now() - 10 * 60_000).toISOString(), liftId);

    // An operator hold stops new snapshots even when the old snapshot is stale.
    const hold = await request(app).post(`/api/v1/admin/lifts/${liftId}/status`).set(auth(superToken)).send({ status: 'hold', active_runs_count: 0 });
    expect(hold.status).toBe(200);
    expect(hold.body.lift).toMatchObject({ status: 'hold', declared_status: 'hold' });
    expect(await countForLift()).toBe(1);

    // A closed lift gets no snapshot either.
    const closed = await request(app).post(`/api/v1/admin/lifts/${liftId}/status`).set(auth(superToken)).send({ status: 'closed', active_runs_count: 0 });
    expect(closed.status).toBe(200);
    expect(await countForLift()).toBe(1);

    // Opening the lift resumes predictions right away.
    const reopened = await request(app).post(`/api/v1/admin/lifts/${liftId}/status`).set(auth(superToken)).send({ status: 'open', active_runs_count: 4 });
    expect(reopened.status).toBe(200);
    expect(await countForLift()).toBe(2);
    const latest = await get(db, 'SELECT * FROM wait_predictions WHERE lift_id = ? ORDER BY predicted_at_utc DESC LIMIT 1', liftId);
    expect(latest.data_mode).toBe('predictive_forecast');

    // Phone motion: a stopped chair puts an open lift on hold and creates no new prediction.
    await run(db, 'UPDATE wait_predictions SET predicted_at_utc = ? WHERE lift_id = ?', new Date(Date.now() - 10 * 60_000).toISOString(), liftId);
    const stopped = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: 'prediction-rider-0001', resort_id: 'alpental', lift_id: liftId, state: 'riding',
      mode: 'location', motion_state: 'stopped', motion_source: 'barometer', motion_seconds: 60,
    });
    expect(stopped.status).toBe(200);
    expect(stopped.body.lift_status).toMatchObject({ status: 'hold', auto_status: true });
    expect(await countForLift()).toBe(2);

    // A moving chair opens the lift again, so predictions start again.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const moving = await request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
      visitor_key: 'prediction-rider-0001', resort_id: 'alpental', lift_id: liftId, state: 'riding',
      mode: 'location', motion_state: 'moving', motion_source: 'barometer', motion_seconds: 5,
    });
    expect(moving.status).toBe(200);
    expect(moving.body.lift_status).toMatchObject({ status: 'open', auto_status: false });
    expect(await countForLift()).toBe(3);
  });

  it('returns a lift wait history for a picked date and time range', async () => {
    // Fixed local times at Alpental (PST, UTC-8 on these dates).
    const observations = [
      { id: 'history-obs-1', at: '2024-02-10T18:00:00.000Z', seconds: 600, source: 'passive_geofence' }, // 10:00 local, 10 min
      { id: 'history-obs-2', at: '2024-02-10T23:00:00.000Z', seconds: 1800, source: 'rfid_scan' }, // 15:00 local, 30 min
      { id: 'history-obs-3', at: '2024-02-11T18:30:00.000Z', seconds: 900, source: 'passive_geofence' }, // 10:30 local, 15 min
    ];
    for (const item of observations) {
      await run(
        db,
        'INSERT INTO anonymized_queue_observations (observation_id, lift_id, observed_at_utc, wait_seconds, source) VALUES (?, ?, ?, ?, ?)',
        item.id, 'armstrong-express', item.at, item.seconds, item.source
      );
    }
    const predictions = [
      { id: 'history-pred-1', at: '2024-02-10T17:55:00.000Z', minutes: 12 }, // 09:55 local
      { id: 'history-pred-2', at: '2024-02-10T22:55:00.000Z', minutes: 20 }, // 14:55 local
      { id: 'history-pred-3', at: '2024-02-11T18:20:00.000Z', minutes: 11 }, // 10:20 local
    ];
    for (const item of predictions) {
      await run(
        db,
        `INSERT INTO wait_predictions (id, resort_id, lift_id, predicted_at_utc, displayed_wait_minutes, forecast_wait_minutes, predicted_arrival_wait_minutes, data_mode, confidence_score, created_at)
         VALUES (?, 'alpental', 'armstrong-express', ?, ?, ?, ?, 'predictive_forecast', 0.5, ?)`,
        item.id, item.at, item.minutes, item.minutes, item.minutes, item.at
      );
    }

    const baseRequest = () => request(app).get('/api/v1/admin/lifts/armstrong-express/wait-history').set(auth(superToken));
    expect((await request(app).get('/api/v1/admin/lifts/armstrong-express/wait-history')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/lifts/julies/wait-history').set(auth(operatorToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/lifts/not-a-lift/wait-history').set(auth(superToken))).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/lifts/armstrong-express/wait-history').query({ from: '2024-02-10', to: '2024-02-11' }).set(auth(operatorToken))).status).toBe(200);

    const full = await baseRequest().query({ from: '2024-02-10', to: '2024-02-11', start_time: '00:00', end_time: '23:59' });
    expect(full.status).toBe(200);
    expect(full.body.lift).toMatchObject({
      id: 'armstrong-express', name: 'Armstrong Express', resort_id: 'alpental', timezone: 'America/Los_Angeles',
    });
    expect(full.body.range).toMatchObject({
      from_date: '2024-02-10', to_date: '2024-02-11', start_time: '00:00', end_time: '23:59', from_utc: '2024-02-10T08:00:00.000Z', days: 2,
    });
    expect(full.body.summary).toMatchObject({
      observations: 3,
      predictions: 3,
      evaluated: 3,
      avg_wait_minutes: 18.3,
      min_wait_minutes: 10,
      max_wait_minutes: 30,
      avg_abs_error_minutes: 5.3,
      within_3_min_pct: 33,
      outliers: 0,
    });
    expect(full.body.observations.map((item) => item.local_time)).toEqual(['10:00', '15:00', '10:30']);
    expect(full.body.observations.map((item) => item.wait_minutes)).toEqual([10, 30, 15]);
    expect(full.body.observations.map((item) => item.predicted_wait_minutes)).toEqual([12, 20, 11]);
    expect(full.body.observations.map((item) => item.abs_error_minutes)).toEqual([2, 10, 4]);
    expect(full.body.observations.map((item) => item.source_label)).toEqual(['App riders', 'RFID scans', 'App riders']);
    expect(full.body.predictions.map((item) => item.wait_minutes)).toEqual([12, 20, 11]);
    const feb10Hour10 = full.body.hourly.find((item) => item.local_date === '2024-02-10' && item.hour === 10);
    expect(feb10Hour10).toMatchObject({ avg_wait_minutes: 10, max_wait_minutes: 10, observations: 1, hour_start_utc: '2024-02-10T18:00:00.000Z' });
    const feb11Hour10 = full.body.hourly.find((item) => item.local_date === '2024-02-11' && item.hour === 10);
    expect(feb11Hour10).toMatchObject({ avg_wait_minutes: 15, observations: 1, predictions: 1, avg_predicted_minutes: 11 });
    expect(JSON.stringify(full.body)).not.toContain('passive_geofence');
    expect(JSON.stringify(full.body)).not.toContain('rfid_scan');

    const morning = await baseRequest().query({ from: '2024-02-10', to: '2024-02-11', start_time: '09:00', end_time: '12:00' });
    expect(morning.status).toBe(200);
    expect(morning.body.summary.observations).toBe(2);
    expect(morning.body.observations.map((item) => item.local_time)).toEqual(['10:00', '10:30']);
    expect(morning.body.summary.predictions).toBe(2);
    expect(morning.body.predictions.map((item) => item.local_time)).toEqual(['09:55', '10:20']);

    const oneDay = await baseRequest().query({ from: '2024-02-11', to: '2024-02-11' });
    expect(oneDay.status).toBe(200);
    expect(oneDay.body.summary.observations).toBe(1);
    expect(oneDay.body.observations[0]).toMatchObject({ local_time: '10:30', wait_minutes: 15, predicted_wait_minutes: 11 });
    expect(oneDay.body.summary.predictions).toBe(1);

    const defaults = await baseRequest();
    expect(defaults.status).toBe(200);
    expect(defaults.body.range.start_time).toBe('00:00');
    expect(defaults.body.range.end_time).toBe('23:59');
    expect(defaults.body.range.days).toBe(7);

    expect((await baseRequest().query({ from: '2024-13-40' })).status).toBe(400);
    expect((await baseRequest().query({ to: 'not-a-date' })).status).toBe(400);
    expect((await baseRequest().query({ from: '2024-02-12', to: '2024-02-10' })).status).toBe(400);
    expect((await baseRequest().query({ start_time: '25:00' })).status).toBe(400);
    expect((await baseRequest().query({ start_time: '17:00', end_time: '08:00' })).status).toBe(400);
    expect((await baseRequest().query({ from: '2023-01-01', to: '2024-02-10' })).status).toBe(400);
  });
});
