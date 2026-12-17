import { ApiError, OfflineError, isOfflineNow } from '@/lib/deviceState';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
const TOKEN_KEY = 'vrtiq_token';

export function getToken() {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null; } catch { return null; }
}

export function setToken(token) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export function clearToken() {
  setToken(null);
}

function buildUrl(path, query) {
  const base = API_BASE.startsWith('http') ? API_BASE : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost'}${API_BASE}`;
  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
  }
  return url.toString();
}

export async function request(path, { method = 'GET', body, query, headers = {}, timeoutMs = 9000, auth = true } = {}) {
  if (isOfflineNow()) throw new OfflineError();
  const token = auth ? getToken() : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new OfflineError('The request timed out. Please try again.');
    if (isOfflineNow() || error instanceof TypeError) throw new OfflineError('You are offline. Saved mountain data will be used.');
    throw error;
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { error: text }; }
  }
  if (!response.ok) {
    const message = data?.error || data?.message || response.statusText || 'Request failed.';
    throw new ApiError(message, response.status, data);
  }
  return data;
}

async function requestAudio(path, { body, timeoutMs = 16000, signal } = {}) {
  if (isOfflineNow()) throw new OfflineError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const handleAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', handleAbort, { once: true });
  }
  let response;
  try {
    response = await fetch(buildUrl(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new OfflineError('The voice request timed out.');
    if (isOfflineNow() || error instanceof TypeError) throw new OfflineError('Could not reach the voice service.');
    throw error;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', handleAbort);
  }
  if (!response.ok) {
    let data = null;
    let message = 'Voice audio failed.';
    try {
      const text = await response.text();
      if (text) {
        try { data = JSON.parse(text); } catch { data = { error: text }; }
        message = data?.error || data?.message || message;
      }
    } catch { /* ignore */ }
    throw new ApiError(message, response.status, data);
  }
  return response.blob();
}

export const api = {
  request,
  auth: {
    login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
    me: () => request('/auth/me'),
    logout: () => request('/auth/logout', { method: 'POST' }),
  },
  resorts: () => request('/resorts', { auth: false }),
  board: (resortIds) => request('/board', { query: { resorts: resortIds?.join(',') }, auth: false }),
  trackingZones: () => request('/tracking/zones', { auth: false }),
  presence: (payload) => request('/app/presence', { method: 'POST', body: payload, auth: false, timeoutMs: 6000 }),
  observations: {
    batch: (observations) => request('/observations/batch', { method: 'POST', body: { observations }, auth: false, timeoutMs: 12000 }),
  },
  routing: {
    recommend: (payload) => request('/routing/recommend', { method: 'POST', body: payload, auth: false }),
  },
  voice: {
    config: () => request('/voice/config', { auth: false, timeoutMs: 8000 }),
    speak: ({ text, voiceId }, options = {}) => requestAudio('/voice/speak', {
      body: { text, voice_id: voiceId },
      ...options,
    }),
  },
  admin: {
    resorts: () => request('/admin/resorts'),
    resort: (id) => request(`/admin/resorts/${id}`),
    snowInsight: (resortId) => request('/admin/insights/snow', { query: resortId ? { resort_id: resortId } : undefined }),
    analytics: (resortId) => request('/admin/analytics', { query: resortId ? { resort_id: resortId } : undefined }),
    liftActivity: (liftId) => request(`/admin/lifts/${liftId}/activity`),
    refreshSnow: (resortId) => request('/admin/snow/refresh', { method: 'POST', body: { resort_id: resortId }, timeoutMs: 30000 }),
    setLiftStatus: (liftId, payload) => request(`/admin/lifts/${liftId}/status`, { method: 'POST', body: payload }),
    quickAddResort: (payload) => request('/admin/resorts/quick-add', { method: 'POST', body: payload, timeoutMs: 35000 }),
    quickAddLift: (resortId, payload) => request(`/admin/resorts/${resortId}/lifts/quick-add`, { method: 'POST', body: payload }),
    updateResort: (resortId, payload) => request(`/admin/resorts/${resortId}`, { method: 'PUT', body: payload }),
    deleteResort: (resortId) => request(`/admin/resorts/${resortId}`, { method: 'DELETE' }),
    updateLift: (liftId, payload) => request(`/admin/lifts/${liftId}`, { method: 'PUT', body: payload }),
    deleteLift: (liftId) => request(`/admin/lifts/${liftId}`, { method: 'DELETE' }),
    contactMessages: () => request('/admin/contact-messages'),
    setContactMessageRead: (id, read = true) => request(`/admin/contact-messages/${id}/read`, { method: 'POST', body: { read } }),
  },
};

export { API_BASE };
