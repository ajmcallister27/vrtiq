const SEED_SESSION_KEY = 'vrtiq_seed_session';
const SEED_ACTIVATED_PREFIX = 'vrtiq_seed_activated_';

export function getSeedSession() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SEED_SESSION_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.token_code ? parsed : null;
  } catch {
    return null;
  }
}

export function setSeedSession(session) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (session) localStorage.setItem(SEED_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SEED_SESSION_KEY);
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vrtiq:seed-session', { detail: session || null }));
  }
}

export function hasActivatedSeedToken(code) {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SEED_ACTIVATED_PREFIX + String(code).toUpperCase()) === '1';
  } catch {
    return false;
  }
}

export function markSeedTokenActivated(code) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SEED_ACTIVATED_PREFIX + String(code).toUpperCase(), '1');
  } catch { /* ignore */ }
}

/**
 * Build an outbound zero-PII queue observation tagged for the active seed
 * campaign when the lift belongs to the seed resort.
 */
export function buildOutboundWaitObservation({ lift, wait_seconds, observed_at_utc, source = 'passive_geofence', is_offline_backfill = false, seedSession = getSeedSession() }) {
  const observation = {
    lift_id: lift.id,
    observed_at_utc,
    wait_seconds: Math.round(wait_seconds),
    source,
    is_offline_backfill: Boolean(is_offline_backfill),
  };
  if (seedSession && seedSession.resort_id === lift.resort_id) {
    observation.source = 'instructor_seed';
    observation.seed_token_code = seedSession.token_code;
  }
  return observation;
}
