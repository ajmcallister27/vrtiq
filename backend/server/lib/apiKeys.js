// API client management for restricted, revocable data access.

import crypto from 'node:crypto';
import { all, get, run } from './db.js';
import { hashApiKey, safeKeyEquals } from './auth.js';
import { httpError } from './admin.js';
import { nowIso, uuid } from './util.js';

export const API_KEY_SCOPES = ['read', 'ingest', 'social'];
export const API_PLANS = ['partner', 'internal', 'paid'];

function parseScopes(raw) {
  if (Array.isArray(raw)) return raw.filter((scope) => API_KEY_SCOPES.includes(scope));
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((scope) => API_KEY_SCOPES.includes(scope)) : [];
  } catch {
    return [];
  }
}

export function serializeApiClient(row) {
  return {
    id: row.id,
    name: row.name,
    plan: row.plan || 'partner',
    key_prefix: row.key_prefix,
    scopes: parseScopes(row.scopes),
    rate_limit_per_minute: Number(row.rate_limit_per_minute) || 60,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    last_used_at: row.last_used_at || null,
    expires_at: row.expires_at || null,
    revoked_at: row.revoked_at || null,
    expired: Boolean(row.expires_at && row.expires_at <= nowIso()),
  };
}

export function generateApiKey() {
  return `vrtiq_live_${crypto.randomBytes(24).toString('hex')}`;
}

export async function listApiClients(db) {
  const rows = await all(db, 'SELECT * FROM api_clients ORDER BY created_at DESC');
  return rows.map(serializeApiClient);
}

export async function createApiClient(db, input = {}) {
  const name = String(input.name || '').trim();
  if (name.length < 2 || name.length > 80) throw httpError(400, 'name must be 2 to 80 characters.');
  const plan = String(input.plan || 'partner');
  if (!API_PLANS.includes(plan)) throw httpError(400, `plan must be one of: ${API_PLANS.join(', ')}.`);
  const scopes = [...new Set((Array.isArray(input.scopes) ? input.scopes : [input.scopes || 'read']).map(String))];
  if (scopes.length === 0 || scopes.some((scope) => !API_KEY_SCOPES.includes(scope))) {
    throw httpError(400, `scopes must use: ${API_KEY_SCOPES.join(', ')}.`);
  }
  const rateLimit = Number(input.rate_limit_per_minute ?? 60);
  if (!Number.isFinite(rateLimit) || rateLimit < 1 || rateLimit > 600) {
    throw httpError(400, 'rate_limit_per_minute must be between 1 and 600.');
  }
  let expiresAt = null;
  if (input.expires_at) {
    const parsed = new Date(input.expires_at);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw httpError(400, 'expires_at must be a future date.');
    }
    expiresAt = parsed.toISOString();
  } else if (input.expires_in_days !== undefined && input.expires_in_days !== null && input.expires_in_days !== '') {
    const days = Number(input.expires_in_days);
    if (!Number.isFinite(days) || days < 1 || days > 3650) throw httpError(400, 'expires_in_days must be between 1 and 3650.');
    expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
  }

  const key = generateApiKey();
  const id = uuid();
  const row = {
    id,
    name,
    plan,
    key_prefix: key.slice(0, 18),
    key_hash: hashApiKey(key),
    scopes: JSON.stringify(scopes),
    rate_limit_per_minute: Math.round(rateLimit),
    is_active: 1,
    created_at: nowIso(),
    expires_at: expiresAt,
  };
  await run(
    db,
    `INSERT INTO api_clients (id, name, plan, key_prefix, key_hash, scopes, rate_limit_per_minute, is_active, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    row.id, row.name, row.plan, row.key_prefix, row.key_hash, row.scopes, row.rate_limit_per_minute, row.created_at, row.expires_at
  );
  return { client: serializeApiClient(row), api_key: key };
}

export async function revokeApiClient(db, id) {
  const existing = await get(db, 'SELECT * FROM api_clients WHERE id = ?', id);
  if (!existing) throw httpError(404, 'API client not found.');
  const revokedAt = existing.revoked_at || nowIso();
  await run(db, 'UPDATE api_clients SET is_active = 0, revoked_at = ? WHERE id = ?', revokedAt, id);
  const updated = await get(db, 'SELECT * FROM api_clients WHERE id = ?', id);
  return serializeApiClient(updated);
}

export async function findApiClientByKey(db, key) {
  if (!key) return null;
  const row = await get(db, 'SELECT * FROM api_clients WHERE key_hash = ?', hashApiKey(key));
  if (!row) return null;
  if (!safeKeyEquals(row.key_hash, hashApiKey(key))) return null;
  return row;
}

export { parseScopes };
