// Anonymous visitor key and presence payload builder for app-use counts.

import { api } from '@/api/client';

const VISITOR_KEY = 'vrtiq_visitor_key';
const SELECTED_KEY = 'vrtiq_selected_resorts';

/** Random anonymous install key. It is only sent so the server can count a
 * daily rotating hash; no personal details are attached to it. */
export function getVisitorKey() {
  try {
    if (typeof localStorage === 'undefined') return null;
    let key = localStorage.getItem(VISITOR_KEY);
    if (!key) {
      key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `vrtiq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(VISITOR_KEY, key);
    }
    return key;
  } catch {
    return null;
  }
}

export function readPrimaryResortId(search = '') {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('resorts') || params.get('resort') || '';
    const first = raw.split(',').map((value) => value.trim()).filter(Boolean)[0];
    if (first) return first;
  } catch { /* ignore */ }
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = JSON.parse(localStorage.getItem(SELECTED_KEY) || 'null');
      if (Array.isArray(saved) && typeof saved[0] === 'string' && saved[0]) return saved[0];
    }
  } catch { /* ignore */ }
  return null;
}

const SNAPSHOT_STATES = {
  IN_QUEUE: 'in_queue',
  RIDING_LIFT: 'riding',
  SKIING_DOWNHILL: 'skiing',
  IN_RESORT: 'in_resort',
};

export function buildPresencePayload({ visitorKey, snapshot, onboardingMode, resortId, motion = null, nowMs = Date.now() }) {
  if (!visitorKey) return null;
  const rawState = snapshot?.state;
  const state = SNAPSHOT_STATES[rawState] || 'browsing';
  const liftId = state === 'in_queue' || state === 'riding' ? (snapshot?.lift_id || null) : null;
  const mode = onboardingMode === 'location' ? 'location' : onboardingMode === 'fallback' ? 'fallback' : 'browser';
  const payload = {
    visitor_key: visitorKey,
    resort_id: resortId || null,
    lift_id: liftId,
    state: liftId ? state : (state === 'skiing' || state === 'in_resort' ? state : 'browsing'),
    mode,
  };
  if (state === 'in_queue' && liftId) {
    payload.queue_entered_at = snapshot?.queue_entry_utc || null;
  }
  if (state === 'riding' && liftId) {
    payload.queue_entered_at = snapshot?.queue_entry_utc || null;
    payload.loaded_at = snapshot?.load_utc || null;
    const wait = Number(snapshot?.last_wait_seconds);
    payload.wait_seconds = Number.isFinite(wait) && wait >= 0 ? Math.round(wait) : null;
    // Phone motion result only: moving/stopped, its source, and how long it
    // has held. Raw pressure and altitude values never leave the phone.
    if (motion && (motion.state === 'moving' || motion.state === 'stopped')) {
      const updatedMs = motion.updated_at ? new Date(motion.updated_at).getTime() : NaN;
      const extraSeconds = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / 1000) : 0;
      payload.motion_state = motion.state;
      payload.motion_source = motion.source === 'gps' ? 'gps' : 'barometer';
      payload.motion_seconds = Math.min(7200, Math.max(0, Math.round((Number(motion.for_seconds) || 0) + extraSeconds)));
    }
  }
  return payload;
}

export function sendPresence(payload) {
  if (!payload) return Promise.resolve(null);
  return api.presence(payload).catch(() => null);
}
