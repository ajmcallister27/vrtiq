// API lockdown: first-party app sessions, issued API keys, scopes, and rate limits.
//
// Browser clients receive a short-lived app token from POST /api/v1/app/session.
// Approved servers use X-API-Key with a key issued by a super admin. Every data
// and ingest route requires one of these, a staff bearer token, or an RFID key.

import { signToken, verifyToken } from './auth.js';
import { findApiClientByKey, parseScopes } from './apiKeys.js';
import { run } from './db.js';
import { nowIso } from './util.js';

export const APP_TOKEN_AUDIENCE = 'vrtiq-app';
export const APP_TOKEN_TTL_SECONDS = Number(process.env.VRTIQ_APP_TOKEN_TTL_SECONDS) || 30 * 60;
export const APP_SESSION_HEADER = 'x-vrtiq-app-token';

const FIRST_PARTY_ORIGIN = /^(?:https:\/\/(?:(?:[a-z0-9-]+\.)?vrtiq\.com|vrtiq\.onrender\.com|vrtiq-api\.vrtiq-backup\.workers\.dev)|(?:capacitor|ionic):\/\/localhost|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)$/i;

export function isFirstPartyOrigin(origin, requestHost = '') {
  if (!origin) return false;
  if (FIRST_PARTY_ORIGIN.test(String(origin))) return true;
  try {
    const originHost = new URL(String(origin)).host;
    const host = String(requestHost).split(',')[0].trim();
    return Boolean(originHost && host && originHost === host);
  } catch {
    return false;
  }
}

export function issueAppToken(secret, ttlSeconds = APP_TOKEN_TTL_SECONDS) {
  return signToken({ scope: 'app', aud: APP_TOKEN_AUDIENCE }, secret, ttlSeconds);
}

export function verifyAppToken(token, secret) {
  const payload = verifyToken(token, secret);
  if (!payload || payload.scope !== 'app' || payload.aud !== APP_TOKEN_AUDIENCE || payload.sub) return null;
  return payload;
}

// Small fixed-window limiter kept in memory per server process.
const buckets = new Map();

// Started only by the Node server entry point. Cloudflare Workers do not allow
// timers in global scope; expired buckets still reset when accessed there.
export function startRateLimitCleanup() {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, 60_000);
  cleanupTimer.unref?.();
  return cleanupTimer;
}

export function consumeRateLimit(key, limit, windowMs = 60_000) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, remaining: Math.max(0, limit - bucket.count), retryAfterSeconds: 0 };
}

export function resetRateLimitsForTests() {
  buckets.clear();
}

function extraAllowedAppOrigins() {
  return new Set(
    String(process.env.APP_SESSION_ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

export function appSessionHandler() {
  return (req, res) => {
    const origin = String(req.headers.origin || '').trim();
    const requestHost = String(req.get('x-forwarded-host') || req.get('host') || '');
    if (!isFirstPartyOrigin(origin, requestHost) && !extraAllowedAppOrigins().has(origin)) {
      return res.status(403).json({
        error: 'App sessions are issued only to first-party vrtIQ clients.',
        code: 'first_party_only',
      });
    }
    const limit = consumeRateLimit(`app-session:${req.ip}`, 120, 10 * 60_000);
    if (!limit.allowed) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many session requests. Try again shortly.', code: 'rate_limited' });
    }
    const token = issueAppToken(req.app.locals.jwtSecret);
    res.set('Cache-Control', 'no-store');
    return res.json({
      token,
      token_type: 'app',
      expires_in: APP_TOKEN_TTL_SECONDS,
      header: 'X-Vrtiq-App-Token',
    });
  };
}

function apiKeyFromRequest(req) {
  const direct = req.headers['x-api-key'];
  if (direct) return String(direct).trim();
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer vrtiq_live_')) return header.slice(7).trim();
  return '';
}

const lastUsedWrites = new Map();
async function touchLastUsed(db, client) {
  const last = lastUsedWrites.get(client.id) || 0;
  if (Date.now() - last < 60_000) return;
  lastUsedWrites.set(client.id, Date.now());
  try {
    await run(db, 'UPDATE api_clients SET last_used_at = ? WHERE id = ?', nowIso(), client.id);
  } catch {
    // A failed telemetry timestamp must not block an otherwise valid request.
  }
}

export function requireDataAccess(db, scope = 'read') {
  return async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('Vary', 'Origin, X-API-Key, X-Vrtiq-App-Token');

    // Signed-in staff can use data routes while working in the admin area.
    if (req.user) {
      req.apiAccess = { type: 'staff', scopes: ['read', 'ingest'] };
      return next();
    }

    const apiKey = apiKeyFromRequest(req);
    if (apiKey) {
      try {
        const client = await findApiClientByKey(db, apiKey);
        if (!client || !client.is_active || client.revoked_at) {
          return res.status(401).json({ error: 'Invalid or revoked API key.', code: 'api_key_invalid' });
        }
        if (client.expires_at && client.expires_at <= nowIso()) {
          return res.status(401).json({ error: 'This API key has expired.', code: 'api_key_expired' });
        }
        const scopes = parseScopes(client.scopes);
        if (!scopes.includes(scope)) {
          return res.status(403).json({ error: `This API key does not have the "${scope}" scope.`, code: 'api_scope_denied' });
        }
        const limit = consumeRateLimit(`api-key:${client.id}`, Number(client.rate_limit_per_minute) || 60);
        if (!limit.allowed) {
          res.set('Retry-After', String(limit.retryAfterSeconds));
          return res.status(429).json({ error: 'API rate limit reached.', code: 'rate_limited' });
        }
        touchLastUsed(db, client);
        req.apiAccess = { type: 'api_key', client_id: client.id, scopes };
        return next();
      } catch (error) {
        return next(error);
      }
    }

    const appToken = String(req.headers[APP_SESSION_HEADER] || '').trim();
    if (appToken) {
      const payload = verifyAppToken(appToken, req.app.locals.jwtSecret);
      if (!payload) {
        const error = { error: 'App session expired or invalid. Request a new session.', code: 'app_token_invalid' };
        return res.status(401).json(error);
      }
      req.apiAccess = { type: 'app', scopes: ['read', 'ingest'] };
      return next();
    }

    res.set('WWW-Authenticate', 'ApiKey');
    return res.status(401).json({
      error: 'API access is restricted. Use the vrtIQ app or an approved API key.',
      code: 'api_access_required',
    });
  };
}
