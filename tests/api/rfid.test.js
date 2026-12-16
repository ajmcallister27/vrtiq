import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';

describe('RFID throughput integration', () => {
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
});
