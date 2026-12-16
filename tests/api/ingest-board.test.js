import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';

describe('consumer board, widget, seed tokens, and zero-PII ingest', () => {
  let fixture;
  let { db, app } = {};

  beforeAll(async () => {
    fixture = await createFixture();
    db = fixture.db;
    app = fixture.app;
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('serves both seeded resorts on the Lift Time Board with wait states and comparison fields', async () => {
    const response = await request(app).get('/api/v1/board').query({ resorts: 'alpental,snoqualmie-west' });
    expect(response.status).toBe(200);
    const { body } = response;
    expect(body.resorts.map((r) => r.id)).toEqual(['alpental', 'snoqualmie-west']);
    expect(body.resorts.map((r) => r.name)).toEqual(['Alpental', 'Summit at Snoqualmie-West']);
    expect(body.best_pick_resort_id).toBeTruthy();
    for (const resort of body.resorts) {
      expect(resort.lifts).toHaveLength(5);
      expect(resort.summary.open_lifts_count).toBe(resort.lifts.filter((lift) => lift.status === 'open').length);
      expect(resort.summary.open_lifts_count).toBeGreaterThanOrEqual(3);
      expect(resort.summary.total_lifts_count).toBe(5);
      expect(typeof resort.summary.avg_wait_minutes).toBe('number');
      expect(typeof resort.summary.new_snow_24h_inches).toBe('number');
      expect(resort.is_best_pick).toBe(resort.id === body.best_pick_resort_id);
      for (const lift of resort.lifts) {
        expect(lift.state).toBeTruthy();
        expect(['live', 'blended', 'predictive_forecast']).toContain(lift.state.data_mode);
        expect(lift.state.provenance_label).toBeTruthy();
        expect(lift.queue_entry_geofence).toBeUndefined();
        expect(lift.downhill_arrivals).toBeUndefined();
      }
    }
    const alpen = body.resorts.find((r) => r.id === 'alpental');
    expect(alpen.lifts.find((l) => l.id === 'international')).toMatchObject({
      snowboard_friendly: false,
      traverse_warning: expect.stringContaining('cat-track'),
    });
    expect(alpen.lifts.find((l) => l.id === 'sessel').status).toBe('closed');
    const modes = new Set(body.resorts.flatMap((r) => r.lifts.map((l) => l.state.data_mode)));
    expect(modes.size).toBeGreaterThanOrEqual(2);
  });

  it('lists resorts and serves a lightweight widget summary', async () => {
    const list = await request(app).get('/api/v1/resorts');
    expect(list.status).toBe(200);
    expect(list.body.resorts.map((r) => r.id).sort()).toEqual(['alpental', 'snoqualmie-west']);

    const widget = await request(app).get('/api/v1/widget/summary').query({ resorts: 'alpental' });
    expect(widget.status).toBe(200);
    expect(widget.body.resorts).toHaveLength(1);
    const summary = widget.body.resorts[0];
    expect(summary).toMatchObject({
      id: 'alpental',
      name: 'Alpental',
      open_lifts_count: 4,
      total_lifts_count: 5,
    });
    expect(typeof summary.avg_wait_minutes).toBe('number');
    expect(summary.best_lift).toBeTruthy();
    expect(summary.best_lift).toEqual(expect.objectContaining({
      id: expect.any(String),
      name: expect.any(String),
      wait_minutes: expect.any(Number),
      data_mode: expect.any(String),
    }));
    expect(summary.lifts).toBeUndefined(); // lightweight payload
  });

  it('serves all geofences for the passive tracking engine', async () => {
    const response = await request(app).get('/api/v1/tracking/zones');
    expect(response.status).toBe(200);
    expect(response.body.resorts).toHaveLength(2);
    expect(response.body.lifts).toHaveLength(10);
    for (const lift of response.body.lifts) {
      for (const key of ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence']) {
        expect(lift[key]?.type).toBe('Polygon');
        expect(lift[key]?.coordinates?.[0]?.length).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('validates ski-school seed tokens and increments activation_count once per validation', async () => {
    const before = await get(db, 'SELECT activation_count FROM instructor_seed_tokens WHERE token_code = ?', 'ALP-SCHOOL-26');
    const response = await request(app).post('/api/v1/seed-tokens/validate').send({ token_code: 'alp-school-26' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      valid: true,
      token_code: 'ALP-SCHOOL-26',
      resort_id: 'alpental',
      resort_name: 'Alpental',
      group_label: 'Alpental Ski School',
      source: 'instructor_seed',
    });
    expect(response.body.activation_count).toBe(before.activation_count + 1);

    const invalid = await request(app).post('/api/v1/seed-tokens/validate').send({ token_code: 'NOPE-000' });
    expect(invalid.status).toBe(200);
    expect(invalid.body.valid).toBe(false);
  });

  it('sanitizes, filters, rejects outliers, accepts offline backfill and downhill arrivals, and writes an anonymized audit trail', async () => {
    const now = new Date();
    const beforeToken = (await get(db, 'SELECT observations_count FROM instructor_seed_tokens WHERE token_code = ?', 'ALP-SCHOOL-26')).observations_count;
    const observations = [
      {
        lift_id: 'armstrong-express',
        observed_at_utc: new Date(now.getTime() - 180_000).toISOString(),
        wait_seconds: 360,
        source: 'passive_geofence',
        user_id: 'user-secret-123',
        device_id: 'device-secret-456',
        ip: '192.0.2.44',
        lat: 47.4417,
        lng: -121.426,
        raw_gps: [[47.4417, -121.426]],
      },
      {
        lift_id: 'armstrong-express',
        observed_at_utc: new Date(now.getTime() - 240_000).toISOString(),
        wait_seconds: 480,
        source: 'passive_geofence',
        is_offline_backfill: true,
      },
      { lift_id: 'armstrong-express', observed_at_utc: new Date(now.getTime() - 60_000).toISOString(), wait_seconds: 12, source: 'passive_geofence' },
      { lift_id: 'armstrong-express', observed_at_utc: new Date(now.getTime() - 60_000).toISOString(), wait_seconds: 8000, source: 'passive_geofence' },
      { lift_id: 'armstrong-express', observed_at_utc: new Date(now.getTime() + 10 * 60_000).toISOString(), wait_seconds: 300, source: 'passive_geofence' },
      { lift_id: 'armstrong-express', observed_at_utc: new Date(now.getTime() - 60_000).toISOString(), wait_seconds: 300, source: 'manual_report' },
      {
        lift_id: 'chair-2', observed_at_utc: new Date(now.getTime() - 120_000).toISOString(), wait_seconds: 240,
        source: 'instructor_seed', seed_token_code: 'ALP-SCHOOL-26', device_id: 'dev-should-vanish',
      },
      {
        lift_id: 'chair-2', observed_at_utc: new Date(now.getTime() - 120_000).toISOString(), wait_seconds: 240,
        source: 'instructor_seed', seed_token_code: 'WEST-SCHOOL-26',
      },
      {
        kind: 'downhill_arrival', lift_id: 'chair-2', arrived_at_utc: new Date(now.getTime() - 60_000).toISOString(),
        velocity_mps: 9.2, source: 'simulator', device_id: 'dev-arrival',
      },
    ];

    const response = await request(app).post('/api/v1/observations/batch').send({ observations });
    expect(response.status).toBe(200);
    const summary = response.body;
    expect(summary.received).toBe(9);
    expect(summary.accepted).toBe(4);
    expect(summary.rejected).toBe(5);
    expect(summary.queue_observations_accepted).toBe(3);
    expect(summary.arrivals_accepted).toBe(1);
    expect(summary.accepted_indexes).toEqual([0, 1, 6, 8]);
    expect(summary.rejected_details).toEqual(expect.arrayContaining([
      { index: 2, reason: 'outlier_below_15s' },
      { index: 3, reason: 'outlier_above_7200s' },
      { index: 4, reason: 'timestamp_in_future' },
      { index: 5, reason: 'invalid_source' },
      { index: 7, reason: 'invalid_seed_token' },
    ]));
    expect(summary.stripped_fields_total).toBe(8);
    expect(summary.recalculated_lifts).toEqual(expect.arrayContaining(['armstrong-express', 'chair-2']));

    // Seed observation counter incremented only for the valid instructor_seed item.
    const afterToken = (await get(db, 'SELECT observations_count FROM instructor_seed_tokens WHERE token_code = ?', 'ALP-SCHOOL-26')).observations_count;
    expect(afterToken).toBe(beforeToken + 1);
    const westToken = await get(db, 'SELECT observations_count FROM instructor_seed_tokens WHERE token_code = ?', 'WEST-SCHOOL-26');
    expect(westToken.observations_count).toBe(0);

    // Stored rows have no PII columns or values.
    const columns = (await all(db, 'PRAGMA table_info(anonymized_queue_observations)')).map((c) => c.name);
    expect(columns).not.toContain('user_id');
    expect(columns).not.toContain('device_id');
    expect(columns).not.toContain('lat');
    const stored360 = await get(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' AND wait_seconds = 360");
    expect(stored360.source).toBe('passive_geofence');
    expect(stored360.is_offline_backfill).toBe(0);
    expect(stored360.observation_id).toBeTruthy();
    const stored480 = await get(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' AND wait_seconds = 480");
    expect(stored480.is_offline_backfill).toBe(1);
    const serializedStored = JSON.stringify(await all(db, "SELECT * FROM anonymized_queue_observations WHERE lift_id IN ('armstrong-express','chair-2')"));
    for (const secret of ['user-secret-123', 'device-secret-456', 'dev-should-vanish', 'dev-arrival', '192.0.2.44', '47.4417']) {
      expect(serializedStored).not.toContain(secret);
    }
    expect((await get(db, "SELECT COUNT(*) AS count FROM downhill_arrivals WHERE lift_id = 'chair-2'")).count).toBeGreaterThanOrEqual(1);

    // Audit rows capture rejection reasons and stripped field names only.
    const auditForOutliers = await all(db, "SELECT * FROM telemetry_audit_log WHERE rejection_reason IN ('outlier_below_15s','outlier_above_7200s')");
    expect(auditForOutliers).toHaveLength(2);
    const auditRow = (await all(db, 'SELECT * FROM telemetry_audit_log WHERE accepted = 1 ORDER BY received_at_utc DESC')).find((row) => (row.stripped_fields || '').includes('user_id'));
    expect(auditRow).toBeTruthy();
    expect(JSON.parse(auditRow.stripped_fields)).toEqual(expect.arrayContaining(['user_id', 'device_id', 'ip', 'lat', 'lng', 'raw_gps']));
    const serializedAudit = JSON.stringify(await all(db, 'SELECT * FROM telemetry_audit_log'));
    for (const secret of ['user-secret-123', 'device-secret-456', 'dev-should-vanish', '192.0.2.44', '47.4417']) {
      expect(serializedAudit).not.toContain(secret);
    }

    // Live engine now sees armstrong-express as live with fresh readings.
    const state = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'armstrong-express'");
    expect(state.data_mode).toBe('live');
    expect(state.last_live_reading_at).toBeTruthy();

    // Rejects empty/invalid batch bodies.
    const empty = await request(app).post('/api/v1/observations/batch').send({ observations: [] });
    expect(empty.status).toBe(400);
  });

  it('exposes telemetry health and a zero-PII anonymization proof to admins', async () => {
    const token = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    const response = await request(app).get('/api/v1/admin/telemetry/health').query({ resort_id: 'alpental' }).set(auth(token));
    expect(response.status).toBe(200);
    const health = response.body;
    expect(health.anonymization_audit.verified_zero_pii).toBe(true);
    expect(health.anonymization_audit.forbidden_columns_persisted).toEqual([]);
    expect(health.anonymization_audit.observation_table_columns).toEqual(expect.arrayContaining(['observation_id', 'lift_id', 'observed_at_utc', 'wait_seconds', 'source', 'is_offline_backfill']));
    expect(health.anonymization_audit.observation_table_columns).not.toContain('user_id');
    expect(health.anonymization_audit.stripped_fields_by_name.user_id).toBeGreaterThanOrEqual(1);
    expect(health.rejections.outlier_below_15s).toBeGreaterThanOrEqual(1);
    expect(health.rejections.outlier_above_7200s).toBeGreaterThanOrEqual(1);
    expect(health.rejections.total_rejected).toBeGreaterThanOrEqual(5);
    expect(health.ingest.offline_backfill_count).toBeGreaterThanOrEqual(1);
    expect(health.ingest.by_source.passive_geofence).toBeGreaterThanOrEqual(2);
    expect(health.ingest.by_source.instructor_seed).toBeGreaterThanOrEqual(1);
    expect(health.recent_observations.length).toBeGreaterThan(0);
    expect(health.recent_audit.length).toBeGreaterThan(0);
    expect(health.coverage.lifts_total).toBe(5);
    expect(health.coverage.live_lift_count).toBeGreaterThanOrEqual(1);
    const raw = JSON.stringify(health);
    for (const secret of ['user-secret-123', 'device-secret-456', 'dev-should-vanish', '192.0.2.44', '47.4417']) {
      expect(raw).not.toContain(secret);
    }
  });

  it('records routing recommendations and splits 100 concurrent balanced riders across lifts', async () => {
    const response = await request(app).post('/api/v1/routing/recommend').send({ resort_id: 'alpental', goal: 'balanced', count: 100 });
    expect(response.status).toBe(200);
    const body = response.body;
    expect(body.count).toBe(100);
    expect(body.persisted).toBe(true);
    expect(body.preview).toBe(false);
    expect(body.distribution.length).toBeGreaterThanOrEqual(2);
    const total = body.distribution.reduce((sum, row) => sum + row.riders, 0);
    expect(total).toBe(100);
    for (const row of body.distribution) {
      expect(row.riders).toBeLessThan(80);
      expect(row.effective_wait_after_minutes).toBeGreaterThanOrEqual(row.predicted_arrival_wait_minutes);
      expect(row.share_pct).toBeGreaterThan(0);
    }
    expect(body.primary).toBeTruthy();
    expect(body.primary.reason).toBeTruthy();
    const stored = await all(db, "SELECT * FROM routing_recommendations WHERE resort_id = 'alpental'");
    expect(stored.reduce((sum, row) => sum + row.rider_count, 0)).toBeGreaterThanOrEqual(100);

    // Preview runs (simulator stress test) compute the split without committing active riders.
    const storedCountBefore = stored.length;
    const preview = await request(app).post('/api/v1/routing/recommend').send({ resort_id: 'alpental', goal: 'balanced', count: 100, preview: true });
    expect(preview.status).toBe(200);
    expect(preview.body.preview).toBe(true);
    expect(preview.body.persisted).toBe(false);
    expect(preview.body.distribution.reduce((sum, row) => sum + row.riders, 0)).toBe(100);
    const storedAfterPreview = await all(db, "SELECT * FROM routing_recommendations WHERE resort_id = 'alpental'");
    expect(storedAfterPreview.length).toBe(storedCountBefore);

    const invalidGoal = await request(app).post('/api/v1/routing/recommend').send({ resort_id: 'alpental', goal: 'lazy', count: 1 });
    expect(invalidGoal.status).toBe(400);
    const missingResort = await request(app).post('/api/v1/routing/recommend').send({ resort_id: 'nowhere', goal: 'balanced' });
    expect(missingResort.status).toBe(404);
  });

  it('simulates 16-minute staleness in a rolled-back preview without changing live data', async () => {
    const before = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'armstrong-express'");
    expect(['live', 'blended']).toContain(before.data_mode);
    const observationsBefore = await all(db, "SELECT observation_id, observed_at_utc FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' ORDER BY observation_id");
    const response = await request(app).post('/api/v1/simulator/staleness').send({ lift_id: 'armstrong-express' });
    expect(response.status).toBe(200);
    expect(response.body.simulated).toBe(true);
    expect(response.body.shifted_observations).toBeGreaterThanOrEqual(1);
    expect(response.body.after_mode).toBe('predictive_forecast');
    expect(response.body.state.provenance_label).toBe('Forecasted · Snow & historical trends');
    // Live state and observation timestamps are untouched after the preview.
    const after = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'armstrong-express'");
    expect(after.data_mode).toBe(before.data_mode);
    expect(after.displayed_wait_minutes).toBe(before.displayed_wait_minutes);
    const observationsAfter = await all(db, "SELECT observation_id, observed_at_utc FROM anonymized_queue_observations WHERE lift_id = 'armstrong-express' ORDER BY observation_id");
    expect(observationsAfter).toEqual(observationsBefore);
  });

  it('keeps attacker-controlled values out of the audit log and normalizes stripped field names', async () => {
    const now = Date.now();
    const observations = [
      {
        lift_id: 'armstrong-express',
        observed_at_utc: new Date(now - 60_000).toISOString(),
        wait_seconds: 300,
        source: 'rider.leak@example.com',
        'rider.leak@example.com': 'secret-key-value',
      },
      {
        lift_id: 'user-secret-123',
        observed_at_utc: new Date(now - 60_000).toISOString(),
        wait_seconds: 300,
        source: 'passive_geofence',
      },
    ];
    const response = await request(app).post('/api/v1/observations/batch').send({ observations });
    expect(response.status).toBe(200);
    expect(response.body.accepted).toBe(0);
    expect(response.body.rejected).toBe(2);
    expect(response.body.rejected_details).toEqual(expect.arrayContaining([
      { index: 0, reason: 'invalid_source' },
      { index: 1, reason: 'unknown_lift' },
    ]));
    const recentAudits = await all(db, 'SELECT * FROM telemetry_audit_log ORDER BY rowid DESC LIMIT 2');
    const serialized = JSON.stringify(recentAudits);
    expect(serialized).not.toContain('rider.leak@example.com');
    expect(serialized).not.toContain('secret-key-value');
    expect(serialized).not.toContain('user-secret-123');
    const invalidSourceAudit = recentAudits.find((row) => row.rejection_reason === 'invalid_source');
    expect(invalidSourceAudit).toMatchObject({ lift_id: 'armstrong-express', source: 'invalid_source' });
    expect(JSON.parse(invalidSourceAudit.stripped_fields)).toEqual(['other_redacted_field']);
    const unknownLiftAudit = recentAudits.find((row) => row.rejection_reason === 'unknown_lift');
    expect(unknownLiftAudit).toMatchObject({ lift_id: 'unknown_lift', source: 'passive_geofence' });
  });

  it('treats retried offline observations with the same client ID as idempotent no-ops', async () => {
    const observation = {
      lift_id: 'chair-2',
      observed_at_utc: new Date(Date.now() - 90_000).toISOString(),
      wait_seconds: 345,
      source: 'passive_geofence',
      is_offline_backfill: true,
      client_observation_id: 'offline-test-0001',
    };
    const first = await request(app).post('/api/v1/observations/batch').send({ observations: [observation] });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ accepted: 1, queue_observations_accepted: 1, duplicates_skipped: 0 });
    const second = await request(app).post('/api/v1/observations/batch').send({ observations: [observation] });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ accepted: 1, queue_observations_accepted: 0, duplicates_skipped: 1 });
    expect(second.body.accepted_indexes).toEqual([0]);
    const stored = await all(db, "SELECT * FROM anonymized_queue_observations WHERE client_observation_id = 'offline-test-0001'");
    expect(stored).toHaveLength(1);
    expect(stored[0].wait_seconds).toBe(345);

    const invalidId = await request(app).post('/api/v1/observations/batch').send({
      observations: [{ ...observation, client_observation_id: 'x' }],
    });
    expect(invalidId.status).toBe(200);
    expect(invalidId.body.rejected_details).toEqual(expect.arrayContaining([{ index: 0, reason: 'invalid_client_observation_id' }]));
  });
});
