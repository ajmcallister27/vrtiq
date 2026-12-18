import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get, run } from '../../backend/server/lib/db.js';
import { recommendRoutes, mulberry32 } from '../../backend/server/lib/routing.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { appAccess, auth, createFixture, getAppToken, loginAs } from './helpers.js';

describe('lifts with two queue lines (left and right)', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let adminToken;

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
    adminToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    // Isolate Armstrong Express so the routing choice is unambiguous.
    await run(db, "UPDATE lifts SET status = 'closed', declared_status = 'closed' WHERE resort_id = 'alpental' AND id != 'armstrong-express'");
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('lets an admin enable two lines per lift and exposes it on board and tracking zones', async () => {
    const invalid = await request(app)
      .put('/api/v1/admin/lifts/armstrong-express')
      .set(auth(adminToken))
      .send({ queue_mode: 'triple' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toMatch(/queue_mode/);

    const saved = await request(app)
      .put('/api/v1/admin/lifts/armstrong-express')
      .set(auth(adminToken))
      .send({ queue_mode: 'dual' });
    expect(saved.status).toBe(200);
    expect(saved.body.queue_mode).toBe('dual');
    expect(saved.body.queue.mode).toBe('dual');
    expect(saved.body.queue.sides.left).toBeTruthy();
    expect(saved.body.queue.sides.right).toBeTruthy();

    const zones = await request(app).get('/api/v1/tracking/zones').set(appAccess(appToken));
    expect(zones.status).toBe(200);
    expect(zones.body.lifts.find((lift) => lift.id === 'armstrong-express').queue_mode).toBe('dual');
    expect(zones.body.lifts.find((lift) => lift.id === 'chair-2').queue_mode).toBe('single');

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.status).toBe(200);
    const lifts = board.body.resorts[0].lifts;
    const armstrong = lifts.find((lift) => lift.id === 'armstrong-express');
    expect(armstrong.queue_mode).toBe('dual');
    expect(armstrong.queue.mode).toBe('dual');
    expect(armstrong.queue.sides.left.label).toBe('Left line');
    expect(armstrong.queue.sides.right.label).toBe('Right line');
    expect(armstrong.queue.side_view).toBe('skiing_toward_lift');
    expect(armstrong.queue.side_hint).toBe('Left and right are as you ski toward the bottom of the lift.');
    const chair2 = lifts.find((lift) => lift.id === 'chair-2');
    expect(chair2.queue_mode).toBe('single');
    expect(chair2.queue).toEqual({ mode: 'single', sides: null });
  });

  it('rejects side readings for single-line lifts and unknown side names', async () => {
    const response = await request(app)
      .post('/api/v1/observations/batch')
      .set(appAccess(appToken))
      .send({
        observations: [
          {
            lift_id: 'chair-2',
            observed_at_utc: new Date(Date.now() - 60_000).toISOString(),
            wait_seconds: 240,
            source: 'passive_geofence',
            queue_side: 'left',
          },
          {
            lift_id: 'armstrong-express',
            observed_at_utc: new Date(Date.now() - 60_000).toISOString(),
            wait_seconds: 240,
            source: 'passive_geofence',
            queue_side: 'up',
          },
        ],
      });
    expect(response.status).toBe(200);
    expect(response.body.accepted).toBe(0);
    expect(response.body.rejected_details).toEqual(expect.arrayContaining([
      { index: 0, reason: 'queue_side_requires_dual_queue' },
      { index: 1, reason: 'invalid_queue_side' },
    ]));
  });

  it('times each line separately, recommends the faster side, and routes riders across both sides', async () => {
    const now = Date.now();
    const response = await request(app)
      .post('/api/v1/observations/batch')
      .set(appAccess(appToken))
      .send({
        observations: [
          { lift_id: 'armstrong-express', observed_at_utc: new Date(now - 100_000).toISOString(), wait_seconds: 60, source: 'passive_geofence', queue_side: 'left' },
          { lift_id: 'armstrong-express', observed_at_utc: new Date(now - 50_000).toISOString(), wait_seconds: 60, source: 'passive_geofence', queue_side: 'left' },
          { lift_id: 'armstrong-express', observed_at_utc: new Date(now - 100_000).toISOString(), wait_seconds: 720, source: 'passive_geofence', queue_side: 'right' },
          { lift_id: 'armstrong-express', observed_at_utc: new Date(now - 50_000).toISOString(), wait_seconds: 720, source: 'passive_geofence', queue_side: 'right' },
        ],
      });
    expect(response.status).toBe(200);
    expect(response.body.accepted).toBe(4);
    expect(response.body.queue_observations_accepted).toBe(4);

    const stored = await all(db, "SELECT queue_side, wait_seconds FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' ORDER BY wait_seconds");
    expect(stored.map((row) => row.queue_side)).toEqual(['left', 'left', 'right', 'right']);

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    const armstrong = board.body.resorts[0].lifts.find((lift) => lift.id === 'armstrong-express');
    const left = armstrong.queue.sides.left;
    const right = armstrong.queue.sides.right;
    expect(left.data_mode).toBe('live');
    expect(right.data_mode).toBe('live');
    expect(left.predicted_arrival_wait_minutes).toBeLessThan(right.predicted_arrival_wait_minutes);
    expect(left.predicted_arrival_wait_minutes).toBeLessThanOrEqual(2);
    expect(right.predicted_arrival_wait_minutes).toBeGreaterThanOrEqual(10);
    expect(left.samples).toBeGreaterThanOrEqual(2);
    expect(right.samples).toBeGreaterThanOrEqual(2);

    const preview = await request(app)
      .post('/api/v1/routing/recommend')
      .set(appAccess(appToken))
      .send({ resort_id: 'alpental', goal: 'balanced', count: 1, preview: true });
    expect(preview.status).toBe(200);
    const primary = preview.body.primary;
    expect(primary.lift_id).toBe('armstrong-express');
    expect(primary.queue_mode).toBe('dual');
    expect(primary.queue_side).toBe('left');
    expect(primary.queue_side_label).toBe('Left line');
    expect(primary.queue_side_view).toBe('skiing_toward_lift');
    expect(primary.queue_side_hint).toBe('Left as you ski toward the bottom of the lift.');
    expect(primary.queue_side_wait_minutes).toBe(left.predicted_arrival_wait_minutes);
    expect(primary.queue_lines.mode).toBe('dual');
    expect(primary.queue_lines.side_hint).toBe('Left and right are as you ski toward the bottom of the lift.');
    expect(primary.queue_lines.sides.left.predicted_arrival_wait_minutes).toBe(left.predicted_arrival_wait_minutes);
    expect(primary.queue_lines.sides.right.predicted_arrival_wait_minutes).toBe(right.predicted_arrival_wait_minutes);
    expect(preview.body.message).toMatch(/use the left line/i);
    expect(preview.body.message).toMatch(/left as you ski toward the bottom of the lift/i);
    expect(preview.body.distribution[0].queue_sides.left.riders).toBe(1);
    expect(preview.body.distribution[0].queue_sides.right.riders).toBe(0);

    const live = await request(app)
      .post('/api/v1/routing/recommend')
      .set(appAccess(appToken))
      .send({ resort_id: 'alpental', goal: 'balanced', count: 1 });
    expect(live.status).toBe(200);
    const storedFirst = await get(db, "SELECT queue_side FROM routing_recommendations WHERE lift_id = 'armstrong-express' AND rider_count = 1");
    expect(storedFirst.queue_side).toBe('left');

    const split = await recommendRoutes(db, {
      resortId: 'alpental',
      goal: 'balanced',
      count: 100,
      rng: mulberry32(2026),
      persist: true,
    });
    expect(split.distribution).toHaveLength(1);
    const armstrongRow = split.distribution[0];
    expect(armstrongRow.lift_id).toBe('armstrong-express');
    expect(armstrongRow.riders).toBe(100);
    expect(armstrongRow.queue_sides.left.riders).toBeGreaterThan(0);
    expect(armstrongRow.queue_sides.right.riders).toBeGreaterThan(0);
    expect(armstrongRow.queue_sides.left.riders + armstrongRow.queue_sides.right.riders).toBe(100);

    const persisted = await all(db, "SELECT queue_side, SUM(rider_count) AS riders FROM routing_recommendations WHERE lift_id = 'armstrong-express' AND recommended_at_utc >= ? GROUP BY queue_side", new Date(Date.now() - 10 * 60_000).toISOString());
    const bySide = Object.fromEntries(persisted.map((row) => [row.queue_side, Number(row.riders)]));
    expect(bySide.left + bySide.right).toBeGreaterThanOrEqual(101);
    expect(bySide.right).toBeGreaterThan(0);
  });

  it('does not name a side when both lines have the same wait', async () => {
    await run(db, "UPDATE lifts SET status = 'closed', declared_status = 'closed' WHERE id = 'armstrong-express'");
    await run(db, "UPDATE lifts SET status = 'open', declared_status = 'open' WHERE id = 'chair-2'");
    const saved = await request(app)
      .put('/api/v1/admin/lifts/chair-2')
      .set(auth(adminToken))
      .send({ queue_mode: 'dual' });
    expect(saved.status).toBe(200);

    const now = Date.now();
    const ingest = await request(app)
      .post('/api/v1/observations/batch')
      .set(appAccess(appToken))
      .send({
        observations: [
          { lift_id: 'chair-2', observed_at_utc: new Date(now - 90_000).toISOString(), wait_seconds: 300, source: 'passive_geofence', queue_side: 'left' },
          { lift_id: 'chair-2', observed_at_utc: new Date(now - 40_000).toISOString(), wait_seconds: 300, source: 'passive_geofence', queue_side: 'left' },
          { lift_id: 'chair-2', observed_at_utc: new Date(now - 90_000).toISOString(), wait_seconds: 300, source: 'passive_geofence', queue_side: 'right' },
          { lift_id: 'chair-2', observed_at_utc: new Date(now - 40_000).toISOString(), wait_seconds: 300, source: 'passive_geofence', queue_side: 'right' },
        ],
      });
    expect(ingest.status).toBe(200);
    expect(ingest.body.accepted).toBe(4);

    const preview = await request(app)
      .post('/api/v1/routing/recommend')
      .set(appAccess(appToken))
      .send({ resort_id: 'alpental', goal: 'balanced', count: 1, preview: true });
    expect(preview.status).toBe(200);
    const primary = preview.body.primary;
    expect(primary.lift_id).toBe('chair-2');
    expect(primary.queue_mode).toBe('dual');
    expect(primary.queue_side).toBeNull();
    expect(primary.queue_side_label).toBeNull();
    expect(primary.queue_side_wait_minutes).toBeNull();
    expect(primary.queue_lines.sides.left.predicted_arrival_wait_minutes).toBe(primary.queue_lines.sides.right.predicted_arrival_wait_minutes);
    expect(preview.body.message).not.toMatch(/use the/i);
    expect(preview.body.distribution[0].queue_sides.left.riders + preview.body.distribution[0].queue_sides.right.riders).toBe(1);
  });
});
