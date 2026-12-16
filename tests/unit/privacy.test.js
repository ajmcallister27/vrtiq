import { describe, expect, it } from 'vitest';
import {
  SAFE_OBSERVATION_FIELDS, SENSITIVE_FIELD_EXAMPLES, persistedPiiColumnsCheck, sanitizeObservation,
} from '../../backend/server/lib/privacy.js';
import { openDatabase } from '../../backend/server/lib/db.js';
import { seedDatabase } from '../../backend/server/seed.js';
import { processObservationBatch } from '../../backend/server/lib/ingest.js';
import { all } from '../../backend/server/lib/db.js';

describe('zero-PII observation sanitizer', () => {
  const raw = {
    lift_id: 'armstrong-express',
    observed_at_utc: '2026-01-17T18:00:00.000Z',
    wait_seconds: 300,
    source: 'passive_geofence',
    is_offline_backfill: true,
    user_id: 'user-secret-123',
    device_id: 'device-secret-456',
    ip: '203.0.113.5',
    lat: 47.4417,
    lng: -121.426,
    latitude: 47.4417,
    longitude: -121.426,
    raw_gps: [[47.4417, -121.426], [47.4522, -121.424]],
    email: 'rider@example.com',
    name: 'Pat Rider',
    phone: '555-0100',
    metadata: { nested: true },
  };

  it('keeps only whitelisted primitive fields and strips all PII', () => {
    const { clean, strippedFields } = sanitizeObservation(raw);
    expect(clean).toEqual({
      lift_id: 'armstrong-express',
      observed_at_utc: '2026-01-17T18:00:00.000Z',
      wait_seconds: 300,
      source: 'passive_geofence',
      is_offline_backfill: true,
    });
    expect(strippedFields).toEqual(expect.arrayContaining([
      'user_id', 'device_id', 'ip', 'lat', 'lng', 'latitude', 'longitude', 'raw_gps', 'email', 'name', 'phone', 'metadata',
    ]));
    expect(strippedFields).not.toContain('lift_id');
    expect(Object.keys(clean).every((key) => SAFE_OBSERVATION_FIELDS.includes(key))).toBe(true);
    const serialized = JSON.stringify(clean);
    for (const value of ['user-secret-123', 'device-secret-456', '203.0.113.5', '47.4417', '-121.426', 'rider@example.com', 'Pat Rider', '555-0100']) {
      expect(serialized).not.toContain(value);
    }
  });

  it('strips removed ski-school token fields from incoming observations', () => {
    const { clean, strippedFields } = sanitizeObservation({
      lift_id: 'armstrong-express', observed_at_utc: '2026-01-17T18:00:00.000Z', wait_seconds: 120,
      source: 'passive_geofence', seed_token_code: 'ALP-SCHOOL-26', instructor_seed_token: 'WEST-SCHOOL-26',
    });
    expect(clean.seed_token_code).toBeUndefined();
    expect(clean.instructor_seed_token).toBeUndefined();
    expect(strippedFields).toContain('other_redacted_field');
    expect(JSON.stringify(clean)).not.toContain('SCHOOL');
  });

  it('strips nested objects even when the key is whitelisted, and rejects non-objects safely', () => {
    const { clean, strippedFields } = sanitizeObservation({
      lift_id: { nested: 'bad' }, observed_at_utc: '2026-01-17T18:00:00.000Z', wait_seconds: 120,
      raw_gps: { lat: 1, lng: 2 },
    });
    expect(clean.lift_id).toBeUndefined();
    expect(strippedFields).toEqual(expect.arrayContaining(['lift_id', 'raw_gps']));
    expect(sanitizeObservation(null)).toEqual({ clean: {}, strippedFields: ['__invalid_payload__'] });
    expect(sanitizeObservation(['not', 'an', 'object']).strippedFields).toEqual(['__invalid_payload__']);
  });

  it('collapses arbitrary attacker-supplied stripped keys into a fixed audit label', () => {
    const { clean, strippedFields } = sanitizeObservation({
      lift_id: 'armstrong-express',
      observed_at_utc: '2026-01-17T18:00:00.000Z',
      wait_seconds: 120,
      source: 'passive_geofence',
      'rider.leak@example.com': 'secret-key-value',
      Email: 'rider@example.com',
    });
    expect(clean).not.toHaveProperty('rider.leak@example.com');
    expect(clean).not.toHaveProperty('Email');
    expect(strippedFields).toEqual(expect.arrayContaining(['other_redacted_field', 'email']));
    expect(strippedFields).not.toContain('rider.leak@example.com');
    expect(JSON.stringify({ clean, strippedFields })).not.toContain('rider.leak@example.com');
    expect(JSON.stringify({ clean, strippedFields })).not.toContain('secret-key-value');
  });

  it('lists representative sensitive field names', () => {
    for (const field of ['user_id', 'device_id', 'ip', 'lat', 'lng']) {
      expect(SENSITIVE_FIELD_EXAMPLES).toContain(field);
    }
  });
});

describe('privacy audit at the persistence layer', () => {
  it('never persists PII values or columns, and records stripped field names only', async () => {
    const db = await openDatabase({ filename: ':memory:' });
    const now = new Date();
    await seedDatabase(db, { now });
    const observedAt = new Date(now.getTime() - 60_000).toISOString();
    const result = await processObservationBatch(db, [{
      lift_id: 'armstrong-express',
      observed_at_utc: observedAt,
      wait_seconds: 420,
      source: 'passive_geofence',
      user_id: 'user-secret-123',
      device_id: 'device-secret-456',
      ip: '198.51.100.77',
      lat: 47.4417,
      lng: -121.426,
      raw_gps: 'trail-secret',
    }], { now });

    expect(result.accepted).toBe(1);
    expect(result.stripped_fields_total).toBe(6);

    const columns = all(db, 'PRAGMA table_info(anonymized_queue_observations)').map((col) => col.name);
    expect(columns).toEqual(expect.arrayContaining(['observation_id', 'lift_id', 'observed_at_utc', 'wait_seconds', 'source', 'is_offline_backfill']));
    for (const forbidden of ['user_id', 'device_id', 'ip', 'lat', 'lng', 'raw_gps', 'email']) {
      expect(columns).not.toContain(forbidden);
    }
    expect(await persistedPiiColumnsCheck(db)).toEqual([]);

    const stored = all(db, 'SELECT * FROM anonymized_queue_observations WHERE wait_seconds = 420 AND observed_at_utc = ?', observedAt);
    expect(stored).toHaveLength(1);
    const storedJson = JSON.stringify(stored[0]);
    for (const secret of ['user-secret-123', 'device-secret-456', '198.51.100.77', '47.4417', '-121.426', 'trail-secret']) {
      expect(storedJson).not.toContain(secret);
    }

    const audit = all(db, 'SELECT * FROM telemetry_audit_log ORDER BY received_at_utc DESC LIMIT 1')[0];
    expect(audit.accepted).toBe(1);
    expect(JSON.parse(audit.stripped_fields)).toEqual(expect.arrayContaining(['user_id', 'device_id', 'ip', 'lat', 'lng', 'raw_gps']));
    const auditJson = JSON.stringify(audit);
    for (const secret of ['user-secret-123', 'device-secret-456', '198.51.100.77', 'trail-secret']) {
      expect(auditJson).not.toContain(secret);
    }
    db.close();
  });
});
