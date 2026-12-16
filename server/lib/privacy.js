import { all, run } from './db.js';
import { nowIso, uuid } from './util.js';

/**
 * Zero-PII ingest boundary. Only these fields are allowed past the boundary.
 * Everything else (user IDs, device IDs, IPs, raw coordinates, e-mails, names,
 * nested GPS trails, arbitrary metadata) is stripped and never persisted.
 */
export const SAFE_OBSERVATION_FIELDS = Object.freeze([
  'lift_id',
  'observed_at_utc',
  'wait_seconds',
  'source',
  'is_offline_backfill',
  'kind',
  'arrived_at_utc',
  'velocity_mps',
  'seed_token_code',
  'instructor_seed_token',
  'client_observation_id',
]);

const SAFE_FIELD_SET = new Set(SAFE_OBSERVATION_FIELDS);

export const SENSITIVE_FIELD_EXAMPLES = Object.freeze([
  'user_id',
  'device_id',
  'ip',
  'lat',
  'lng',
  'latitude',
  'longitude',
  'raw_gps',
  'email',
  'name',
  'phone',
]);

// Only these fixed labels may reach the audit table as stripped field names.
// Unknown attacker-supplied keys collapse into one generic bucket so PII can
// never be smuggled into telemetry_audit_log through a key name.
export const AUDIT_STRIPPED_FIELD_NAMES = Object.freeze([
  ...SAFE_OBSERVATION_FIELDS,
  ...SENSITIVE_FIELD_EXAMPLES,
  'metadata', 'extra', 'extra_fields', 'debug', 'notes', 'tags', 'coordinates', 'coords',
  'gps', 'gps_trail', 'session_id', 'userid', 'deviceid', 'ip_address', 'rawgps',
  'token', 'auth', 'password', 'cookie', 'authorization', 'referrer', 'user_agent',
  '__invalid_payload__', 'other_redacted_field', 'additional_fields_redacted',
]);
const AUDIT_FIELD_SET = new Set(AUDIT_STRIPPED_FIELD_NAMES);
const MAX_AUDIT_FIELDS = 24;

export const AUDIT_SOURCES = Object.freeze([
  'passive_geofence', 'instructor_seed', 'simulator', 'rfid_scan', 'invalid_source',
]);

function isPrimitive(value) {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

export function normalizeStrippedFieldName(field) {
  const normalized = String(field ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return AUDIT_FIELD_SET.has(normalized) ? normalized : 'other_redacted_field';
}

export function normalizeStrippedFields(fields) {
  const unique = [];
  const seen = new Set();
  for (const field of Array.isArray(fields) ? fields : []) {
    const name = normalizeStrippedFieldName(field);
    if (seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }
  if (unique.length > MAX_AUDIT_FIELDS) {
    return [...unique.slice(0, MAX_AUDIT_FIELDS - 1), 'additional_fields_redacted'];
  }
  return unique;
}

/**
 * Whitelist sanitizer. Returns a clean object plus normalized names (never
 * values) of fields that were stripped.
 */
export function sanitizeObservation(raw) {
  const clean = {};
  const stripped = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { clean, strippedFields: ['__invalid_payload__'] };
  }

  for (const [key, value] of Object.entries(raw)) {
    if (!SAFE_FIELD_SET.has(key) || !isPrimitive(value)) {
      stripped.push(key);
      continue;
    }
    clean[key] = value;
  }

  // Normalize seed token aliases to one safe campaign code.
  const tokenCode = clean.seed_token_code ?? clean.instructor_seed_token;
  delete clean.instructor_seed_token;
  if (tokenCode !== undefined && tokenCode !== null && String(tokenCode).trim() !== '') {
    clean.seed_token_code = String(tokenCode).trim();
  } else {
    delete clean.seed_token_code;
  }

  return { clean, strippedFields: normalizeStrippedFields(stripped) };
}

/**
 * Express middleware for the public observation batch route. Downstream
 * handlers only receive sanitized items.
 */
export function zeroPiiIngestMiddleware(req, res, next) {
  const rawList = Array.isArray(req.body?.observations) ? req.body.observations : [];
  // Each wrapper is already sanitized. Downstream code only sees whitelisted
  // clean fields plus stripped field names (never values).
  req.sanitizedObservations = rawList.map((raw) => sanitizeObservation(raw));
  req.observationIngressCount = rawList.length;
  next();
}

/**
 * Defense-in-depth audit helper. Lists any persisted column names that could
 * hold personal data (always empty for the anonymized telemetry tables).
 */
export async function persistedPiiColumnsCheck(db) {
  const tables = ['anonymized_queue_observations', 'downhill_arrivals', 'telemetry_audit_log', 'routing_recommendations'];
  const forbidden = new Set([
    'user_id', 'userid', 'device_id', 'deviceid', 'ip', 'ip_address', 'ipaddress',
    'lat', 'lng', 'latitude', 'longitude', 'altitude', 'raw_gps', 'rawgps', 'email',
    'name', 'phone', 'coordinates', 'coords', 'gps_trail', 'session_id',
  ]);
  const findings = [];
  for (const table of tables) {
    const columns = await all(db, `PRAGMA table_info(${table})`);
    for (const column of columns) {
      if (forbidden.has(String(column.name).toLowerCase())) {
        findings.push(`${table}.${column.name}`);
      }
    }
  }
  return findings;
}

export async function writeAuditLog(db, entry) {
  const source = entry.source ? (AUDIT_SOURCES.includes(entry.source) ? entry.source : 'invalid_source') : null;
  const reason = entry.rejection_reason && /^[a-z0-9_]{1,64}$/.test(entry.rejection_reason) ? entry.rejection_reason : null;
  const rawWait = Number(entry.wait_seconds);
  const waitSeconds = Number.isFinite(rawWait) && Math.abs(rawWait) <= 86_400 ? Math.round(rawWait) : null;
  await run(
    db,
    `INSERT INTO telemetry_audit_log
      (id, received_at_utc, lift_id, source, accepted, rejection_reason, stripped_fields, is_offline_backfill, wait_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(),
    entry.received_at_utc || nowIso(),
    entry.lift_id || null,
    source,
    entry.accepted ? 1 : 0,
    reason,
    JSON.stringify(normalizeStrippedFields(entry.stripped_fields)),
    entry.is_offline_backfill ? 1 : 0,
    waitSeconds
  );
}
