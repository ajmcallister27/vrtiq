import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get, run } from '../../backend/server/lib/db.js';
import { updateLiftOperatingState } from '../../backend/server/lib/liftStatus.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs, getAppToken, appAccess } from './helpers.js';

describe('phone motion decides lift status', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let superToken;

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
  });

  afterAll(async () => {
    await fixture.close();
  });

  const presence = (body) => request(app).post('/api/v1/app/presence').set(appAccess(appToken)).send({
    visitor_key: 'motion-rider-0001',
    resort_id: 'alpental',
    mode: 'location',
    ...body,
  });

  const getLift = (id) => get(db, 'SELECT * FROM lifts WHERE id = ?', id);
  const getBoardLift = async (resortId, liftId) => {
    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: resortId });
    expect(board.status).toBe(200);
    return board.body.resorts[0].lifts.find((lift) => lift.id === liftId);
  };

  it('marks an open lift as moving and shows it on the board and admin views', async () => {
    const now = Date.now();
    const response = await presence({
      lift_id: 'armstrong-express',
      state: 'riding',
      queue_entered_at: new Date(now - 8 * 60_000).toISOString(),
      loaded_at: new Date(now - 30_000).toISOString(),
      wait_seconds: 450,
      motion_state: 'moving',
      motion_source: 'barometer',
      motion_seconds: 10,
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      state: 'riding',
      lift_id: 'armstrong-express',
      motion_state: 'moving',
      motion_source: 'barometer',
    });
    expect(response.body.lift_status).toMatchObject({
      status: 'open',
      declared_status: 'open',
      auto_status: false,
      motion: { state: 'moving', source: 'barometer' },
    });

    const lift = await getBoardLift('alpental', 'armstrong-express');
    expect(lift.status).toBe('open');
    expect(lift.motion).toMatchObject({ state: 'moving', source: 'barometer' });
    expect(lift.auto_status).toBe(false);

    const activity = await request(app).get('/api/v1/admin/lifts/armstrong-express/activity').set(auth(superToken));
    expect(activity.status).toBe(200);
    expect(activity.body.lift.status).toBe('open');
    expect(activity.body.lift.motion.state).toBe('moving');
    expect(activity.body.current_users.riding).toBe(1);
    expect(activity.body.current_users.people[0].motion).toMatchObject({ state: 'moving', source: 'barometer' });
  });

  it('puts an open lift on hold when the chair stops for 45 seconds and closes it after 10 minutes', async () => {
    const stopped = await presence({
      lift_id: 'armstrong-express', state: 'riding',
      motion_state: 'stopped', motion_source: 'barometer', motion_seconds: 50,
    });
    expect(stopped.status).toBe(200);
    expect(stopped.body.lift_status).toMatchObject({
      status: 'hold', declared_status: 'open', auto_status: true, status_reason: 'chair_stopped',
      motion: { state: 'stopped' },
    });
    let lift = await getBoardLift('alpental', 'armstrong-express');
    expect(lift).toMatchObject({ status: 'hold', declared_status: 'open', auto_status: true, status_source: 'motion' });

    const admin = await request(app).get('/api/v1/admin/analytics').query({ resort_id: 'alpental' }).set(auth(superToken));
    expect(admin.body.lifts.find((item) => item.id === 'armstrong-express')).toMatchObject({
      status: 'hold', declared_status: 'open', auto_status: true,
      motion: { state: 'stopped' },
    });

    // The chair moves again: the lift is open again.
    const moving = await presence({
      lift_id: 'armstrong-express', state: 'riding',
      motion_state: 'moving', motion_source: 'barometer', motion_seconds: 4,
    });
    expect(moving.body.lift_status).toMatchObject({ status: 'open', auto_status: false, motion: { state: 'moving' } });
    expect((await getBoardLift('alpental', 'armstrong-express')).status).toBe('open');

    // A long stop with no movement closes the lift.
    const stoppedLong = await presence({
      lift_id: 'armstrong-express', state: 'riding',
      motion_state: 'stopped', motion_source: 'barometer', motion_seconds: 605,
    });
    expect(stoppedLong.body.lift_status).toMatchObject({
      status: 'closed', declared_status: 'open', auto_status: true, status_reason: 'chair_stopped_long',
    });
    expect((await getBoardLift('alpental', 'armstrong-express')).status).toBe('closed');
  });

  it('uses phone motion to decide if a lift marked closed is really open', async () => {
    const closed = await request(app)
      .post('/api/v1/admin/lifts/chair-2/status')
      .set(auth(superToken))
      .send({ status: 'closed', active_runs_count: 0 });
    expect(closed.status).toBe(200);
    expect(closed.body.lift).toMatchObject({ status: 'closed', declared_status: 'closed', auto_status: false });

    const moving = await presence({
      lift_id: 'chair-2', state: 'riding',
      motion_state: 'moving', motion_source: 'barometer', motion_seconds: 6,
    });
    expect(moving.body.lift_status).toMatchObject({
      status: 'open', declared_status: 'closed', auto_status: true, status_reason: 'chair_moving',
    });
    const lift = await getBoardLift('alpental', 'chair-2');
    expect(lift).toMatchObject({ status: 'open', declared_status: 'closed', auto_status: true });
    const activity = await request(app).get('/api/v1/admin/lifts/chair-2/activity').set(auth(superToken));
    expect(activity.body.lift).toMatchObject({ status: 'open', declared_status: 'closed', auto_status: true });

    // An operator status change clears the automatic status until new phone reports arrive.
    const reopened = await request(app)
      .post('/api/v1/admin/lifts/chair-2/status')
      .set(auth(superToken))
      .send({ status: 'open', active_runs_count: 4 });
    expect(reopened.status).toBe(200);
    expect(reopened.body.lift).toMatchObject({ status: 'open', declared_status: 'open', auto_status: false });
  });

  it('keeps a recent automatic hold briefly, then goes back to the operator status', async () => {
    const stopped = await presence({
      lift_id: 'international', state: 'riding',
      motion_state: 'stopped', motion_source: 'barometer', motion_seconds: 60,
    });
    expect(stopped.body.lift_status).toMatchObject({ status: 'hold', declared_status: 'open', auto_status: true });
    expect((await getLift('international')).status).toBe('hold');

    const baseMs = Date.now();
    await updateLiftOperatingState(db, 'international', { now: new Date(baseMs + 5 * 60_000) });
    let lift = await getLift('international');
    expect(lift.status).toBe('hold');
    expect(lift.auto_status_at).toBeTruthy();
    expect(lift.motion_state).toBe('unknown');

    await updateLiftOperatingState(db, 'international', { now: new Date(baseMs + 16 * 60_000) });
    lift = await getLift('international');
    expect(lift.status).toBe('open');
    expect(lift.status_reason).toBe('declared');
    expect(lift.auto_status_at).toBeNull();
    expect(lift.motion_state).toBe('unknown');
  });

  it('opens a lift marked closed by the resort after two recent rides', async () => {
    const closed = await request(app)
      .post('/api/v1/admin/lifts/dodge-ridge/status')
      .set(auth(superToken))
      .send({ status: 'closed', active_runs_count: 0 });
    expect(closed.status).toBe(200);
    expect(closed.body.lift).toMatchObject({ status: 'closed', declared_status: 'closed', auto_status: false });

    const rider = {
      visitor_key: 'auto-open-rider-0001', resort_id: 'snoqualmie-west', lift_id: 'dodge-ridge', mode: 'location',
    };
    // First ride: one rider on the chair is not enough.
    const firstRide = await presence({ ...rider, state: 'riding', loaded_at: new Date(Date.now() - 60_000).toISOString() });
    expect(firstRide.status).toBe(200);
    expect(firstRide.body.lift_status).toMatchObject({
      status: 'closed', declared_status: 'closed', auto_status: false, status_reason: 'declared',
    });
    // Finish the first ride: one completed ride is still not enough.
    const firstDone = await presence({ ...rider, lift_id: null, state: 'skiing' });
    expect(firstDone.status).toBe(200);
    expect(firstDone.body.recorded_ride_seconds).toBeGreaterThanOrEqual(20);
    expect(await getBoardLift('snoqualmie-west', 'dodge-ridge')).toMatchObject({
      status: 'closed', declared_status: 'closed', status_reason: 'declared',
    });

    // Second ride starts: now two rides are recent, so the closed lift shows open.
    const secondRide = await presence({ ...rider, state: 'riding', loaded_at: new Date().toISOString() });
    expect(secondRide.status).toBe(200);
    expect(secondRide.body.lift_status).toMatchObject({
      status: 'open', declared_status: 'closed', auto_status: true, status_reason: 'riders_riding', status_source: 'riders',
    });
    const boardLift = await getBoardLift('snoqualmie-west', 'dodge-ridge');
    expect(boardLift).toMatchObject({
      status: 'open', declared_status: 'closed', auto_status: true, status_reason: 'riders_riding', status_source: 'riders',
    });
    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'snoqualmie-west' });
    expect(board.body.resorts[0].summary.open_lifts_count).toBeGreaterThanOrEqual(1);

    // After the ride window passes with no more rides, the resort status returns.
    const later = await updateLiftOperatingState(db, 'dodge-ridge', {
      now: new Date(Date.now() + 32 * 60_000),
    });
    expect(later.lift).toMatchObject({ status: 'closed', declared_status: 'closed', status_reason: 'declared' });
    expect(later.operating).toMatchObject({ status: 'closed', status_source: 'declared', auto_status: false });
  });

  it('uses two recent queue load reports to open a closed lift', async () => {
    const closed = await request(app)
      .post('/api/v1/admin/lifts/julies/status')
      .set(auth(superToken))
      .send({ status: 'closed', active_runs_count: 0 });
    expect(closed.status).toBe(200);
    const declaredMs = new Date((await getLift('julies')).declared_at).getTime();
    const base = declaredMs + 1000;
    const insertLoad = (offset) => run(
      db,
      'INSERT INTO anonymized_queue_observations (observation_id, lift_id, observed_at_utc, wait_seconds, source) VALUES (?, ?, ?, ?, ?)',
      `julies-load-${offset}`, 'julies', new Date(base + offset).toISOString(), 180, 'passive_geofence'
    );
    // One report alone is not enough; two independent load reports open it.
    await insertLoad(0);
    const one = await updateLiftOperatingState(db, 'julies', { now: new Date(base + 500) });
    expect(one.lift).toMatchObject({ status: 'closed', declared_status: 'closed', status_reason: 'declared' });
    await insertLoad(1000);
    const two = await updateLiftOperatingState(db, 'julies', { now: new Date(base + 1500) });
    expect(two.lift).toMatchObject({ status: 'open', declared_status: 'closed', status_reason: 'riders_riding' });
  });

  it('validates motion fields and stores no raw sensor values', async () => {
    expect((await presence({ lift_id: 'armstrong-express', state: 'riding', motion_state: 'jumping' })).status).toBe(400);
    expect((await presence({ lift_id: 'armstrong-express', state: 'riding', motion_state: 'moving', motion_source: 'camera' })).status).toBe(400);
    expect((await presence({ lift_id: 'armstrong-express', state: 'riding', motion_state: 'moving', motion_seconds: -5 })).status).toBe(400);
    expect((await presence({ lift_id: 'armstrong-express', state: 'riding', motion_state: 'moving', motion_seconds: 9000 })).status).toBe(400);

    // Motion is stored only while riding on a chair.
    const queue = await presence({ lift_id: 'armstrong-express', state: 'in_queue', motion_state: 'moving', motion_seconds: 10 });
    expect(queue.status).toBe(200);
    expect(queue.body.motion_state).toBeNull();

    const columns = (await all(db, 'PRAGMA table_info(app_presence)')).map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(['motion_state', 'motion_source', 'motion_at', 'motion_seconds']));
    for (const forbidden of ['pressure', 'pressure_hpa', 'altitude', 'altitude_m', 'lat', 'lng', 'visitor_key', 'ip']) {
      expect(columns).not.toContain(forbidden);
    }
    const rows = JSON.stringify(await all(db, 'SELECT * FROM app_presence'));
    expect(rows).not.toContain('motion-rider-0001');
  });
});
