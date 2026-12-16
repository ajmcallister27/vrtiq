import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get, run } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';

describe('RFID throughput integration, sponsor trigger filtering, and click tracking', () => {
  let fixture;
  let { db, app } = {};
  let superToken;
  let operatorToken;

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    operatorToken = await loginAs(app, SEED_ACCOUNTS.snoqualmieOperator);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('requires an admin to generate a scoped RFID key and rejects missing or wrong keys', async () => {
    const noKeyYet = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .send({ resort_id: 'alpental', lift_id: 'armstrong-express', scans_per_minute: 40 });
    expect(noKeyYet.status).toBe(401);

    const forbiddenOperator = await request(app)
      .post('/api/v1/admin/resorts/alpental/rfid-key/rotate')
      .set(auth(operatorToken))
      .send({});
    expect(forbiddenOperator.status).toBe(403);

    const rotate = await request(app)
      .post('/api/v1/admin/resorts/alpental/rfid-key/rotate')
      .set(auth(superToken))
      .send({});
    expect(rotate.status).toBe(200);
    expect(rotate.body.rfid_api_key).toMatch(/^vrtiq_rfid_/);
    expect(rotate.body.notice).toContain('cannot be shown again');

    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(superToken));
    expect(detail.status).toBe(200);
    expect(detail.body.resort.has_rfid_key).toBe(true);
    expect(detail.body.resort.rfid_api_key_hash).toBeUndefined();
    expect(JSON.stringify(detail.body)).not.toContain(rotate.body.rfid_api_key);

    const missing = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .send({ resort_id: 'alpental', lift_id: 'armstrong-express', scans_per_minute: 40 });
    expect(missing.status).toBe(401);

    const wrong = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', 'vrtiq_rfid_wrong_key')
      .send({ resort_id: 'alpental', lift_id: 'armstrong-express', scans_per_minute: 40 });
    expect(wrong.status).toBe(401);

    // Valid key: 40 scans/min vs 2,400/hr = 40/min capacity → ratio 1 → 6 min wait.
    const valid = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ resort_id: 'alpental', lift_id: 'armstrong-express', scans_per_minute: 40 });
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({
      ok: true,
      resort_id: 'alpental',
      lift_id: 'armstrong-express',
      scans_per_minute: 40,
      capacity_per_minute: 40,
      derived_wait_minutes: 6,
    });
    expect(valid.body.state).toEqual(expect.objectContaining({
      displayed_wait_minutes: expect.any(Number),
      predicted_arrival_wait_minutes: expect.any(Number),
      data_mode: expect.any(String),
      provenance_label: 'Live · RFID gate throughput',
    }));
    expect(valid.body.derived_wait_seconds).toBe(360);
    expect(valid.body.state.displayed_wait_minutes).toBe(6);
    const rfidObservation = (await all(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' AND source = 'rfid_scan' ORDER BY observed_at_utc DESC LIMIT 1"))[0];
    expect(rfidObservation.wait_seconds).toBe(360);
    expect(rfidObservation.is_offline_backfill).toBe(0);

    // High scan push clamps to a 120-minute maximum (5× capacity → 30 min).
    const busy = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('Authorization', `Bearer ${rotate.body.rfid_api_key}`)
      .send({ lift_id: 'armstrong-express', scans_per_minute: 200 });
    expect(busy.status).toBe(200);
    expect(busy.body.derived_wait_minutes).toBe(30);

    const negative = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ lift_id: 'armstrong-express', scans_per_minute: -2 });
    expect(negative.status).toBe(400);

    const zero = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ lift_id: 'armstrong-express', scans_per_minute: 0 });
    expect(zero.status).toBe(400);

    // A very low scan rate is clamped to the 15-second outlier floor.
    const low = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ lift_id: 'armstrong-express', scans_per_minute: 1 });
    expect(low.status).toBe(200);
    expect(low.body.derived_wait_seconds).toBe(15);
    expect(low.body.state.provenance_label).toBe('Live · RFID gate throughput');
    const lowObservation = (await all(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' AND source = 'rfid_scan' ORDER BY observed_at_utc DESC, rowid DESC LIMIT 1"))[0];
    expect(lowObservation.wait_seconds).toBe(15);

    const unknownLift = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ lift_id: 'not-a-lift', scans_per_minute: 10 });
    expect(unknownLift.status).toBe(404);

    const mismatch = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ resort_id: 'snoqualmie-west', lift_id: 'armstrong-express', scans_per_minute: 10 });
    expect(mismatch.status).toBe(400);

    // Rotating invalidates the previous key.
    const rotateAgain = await request(app)
      .post('/api/v1/admin/resorts/alpental/rfid-key/rotate')
      .set(auth(superToken))
      .send({});
    expect(rotateAgain.status).toBe(200);
    const oldKey = await request(app)
      .post('/api/v1/integrations/rfid-throughput')
      .set('x-rfid-api-key', rotate.body.rfid_api_key)
      .send({ lift_id: 'armstrong-express', scans_per_minute: 10 });
    expect(oldKey.status).toBe(401);
  });

  it('filters sponsors by active flag, strict wait trigger, and inclusive local-hour window', async () => {
    // Deterministic wait state: every open Alpental lift shows 20 minutes, average = 20.
    for (const liftId of ['armstrong-express', 'chair-2', 'international', 'st-bernard']) {
      await run(db, 'UPDATE lift_wait_states SET displayed_wait_minutes = 20, predicted_arrival_wait_minutes = 20 WHERE lift_id = ?', liftId);
    }
    const boardBefore = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(boardBefore.body.resorts[0].summary.avg_wait_minutes).toBe(20);
    const localHour = boardBefore.body.resorts[0].local_hour;

    // Deactivate seeded sponsors so the new campaign is the only candidate.
    const seeded = await request(app).get('/api/v1/admin/resorts/alpental/sponsors').set(auth(superToken));
    expect(seeded.status).toBe(200);
    for (const sponsor of seeded.body.sponsors) {
      const pause = await request(app).put(`/api/v1/admin/sponsors/${sponsor.id}`).set(auth(superToken)).send({ is_active: false });
      expect(pause.status).toBe(200);
    }

    const created = await request(app)
      .post('/api/v1/admin/resorts/alpental/sponsors')
      .set(auth(superToken))
      .send({
        business_name: 'Trigger Test Lodge',
        category: 'lodge_dining',
        headline: 'Warm up with cocoa',
        offer_details: '$4 cocoa during peak waits',
        cta_text: 'See menu',
        cta_url: 'https://example.com/cocoa',
        trigger_min_wait_minutes: 15,
        active_start_hour: 0,
        active_end_hour: 23,
        is_active: true,
      });
    expect(created.status).toBe(201);
    const sponsorId = created.body.sponsor.id;
    expect(created.body.sponsor).toMatchObject({ impressions: 0, clicks: 0, ctr_pct: 0, is_active: true });

    // avgWait 20 > trigger 15 and window 0–23 includes any local hour → eligible.
    const eligible = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(eligible.body.resorts[0].sponsor).toMatchObject({
      id: sponsorId,
      business_name: 'Trigger Test Lodge',
      headline: 'Warm up with cocoa',
      trigger_min_wait_minutes: 15,
    });
    expect(eligible.body.resorts[0].sponsor.impressions).toBeUndefined();

    // Strict trigger: avgWait 20 is NOT > 20.
    const raised = await request(app).put(`/api/v1/admin/sponsors/${sponsorId}`).set(auth(superToken)).send({ trigger_min_wait_minutes: 20 });
    expect(raised.status).toBe(200);
    const strict = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(strict.body.resorts[0].sponsor).toBeNull();

    // Lower trigger, but move the window to a single hour that is not the current local hour.
    const excludedHour = localHour === 0 ? 1 : 0;
    const windowed = await request(app).put(`/api/v1/admin/sponsors/${sponsorId}`).set(auth(superToken)).send({
      trigger_min_wait_minutes: 15, active_start_hour: excludedHour, active_end_hour: excludedHour,
    });
    expect(windowed.status).toBe(200);
    const outOfWindow = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(outOfWindow.body.resorts[0].sponsor).toBeNull();

    // Restore all-day window but pause the campaign.
    const paused = await request(app).put(`/api/v1/admin/sponsors/${sponsorId}`).set(auth(superToken)).send({
      active_start_hour: 0, active_end_hour: 23, is_active: false,
    });
    expect(paused.status).toBe(200);
    const pausedBoard = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(pausedBoard.body.resorts[0].sponsor).toBeNull();

    // Reactivate: eligible again, then track impressions and clicks.
    const resumed = await request(app).put(`/api/v1/admin/sponsors/${sponsorId}`).set(auth(superToken)).send({ is_active: true });
    expect(resumed.status).toBe(200);
    const back = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(back.body.resorts[0].sponsor.id).toBe(sponsorId);

    for (let i = 0; i < 2; i += 1) {
      const impression = await request(app).post(`/api/v1/sponsors/${sponsorId}/impression`).send({});
      expect(impression.status).toBe(200);
    }
    const click = await request(app).post(`/api/v1/sponsors/${sponsorId}/click`).send({});
    expect(click.status).toBe(200);
    expect(click.body).toMatchObject({ ok: true, clicks: 1, cta_url: 'https://example.com/cocoa' });

    const list = await request(app).get('/api/v1/admin/resorts/alpental/sponsors').set(auth(superToken));
    const row = list.body.sponsors.find((s) => s.id === sponsorId);
    expect(row).toMatchObject({ impressions: 2, clicks: 1, ctr_pct: 50, is_active: true });

    const missing = await request(app).post('/api/v1/sponsors/not-real/impression').send({});
    expect(missing.status).toBe(404);

    const deleted = await request(app).delete(`/api/v1/admin/sponsors/${sponsorId}`).set(auth(superToken));
    expect(deleted.status).toBe(200);
    const afterDelete = await request(app).get('/api/v1/board').query({ resorts: 'alpental' });
    expect(afterDelete.body.resorts[0].sponsor).toBeNull();
  });
});
