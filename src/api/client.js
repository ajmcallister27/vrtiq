// Fetch wrapper for the vrtIQ API: base URL, timeouts, auth token, app sessions, and endpoint helpers.

import { ApiError, OfflineError, isOfflineNow } from '@/lib/deviceState';

const DEFAULT_BACKUP_API_BASE = 'https://vrtiq-api.vrtiq-backup.workers.dev/api/v1';
const PRIMARY_API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
const BACKUP_API_BASE = (
  import.meta.env.VITE_API_BACKUP_URL
  || (PRIMARY_API_BASE.startsWith('http') ? DEFAULT_BACKUP_API_BASE : '')
).replace(/\/$/, '');
const API_BASE = PRIMARY_API_BASE;
// After the primary stops answering, try the backup first for two minutes
// before checking the primary again.
const PRIMARY_RETRY_MS = 2 * 60_000;
const TOKEN_KEY = 'vrtiq_token';
const APP_SESSION_KEY = 'vrtiq_app_session';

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

let primaryUnavailableUntil = 0;

function normalizeBase(base) {
  return base.startsWith('http') ? base : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost'}${base}`;
}

function buildUrl(base, path, query) {
  const url = new URL(`${normalizeBase(base)}${path.startsWith('/') ? path : `/${path}`}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
  }
  return url.toString();
}

function availableBases() {
  const bases = [PRIMARY_API_BASE, BACKUP_API_BASE].filter((base, index, list) => base && list.indexOf(base) === index);
  if (bases.length > 1 && primaryUnavailableUntil > Date.now()) return [bases[1], bases[0]];
  return bases;
}

function markBaseFailed(base) {
  if (base === PRIMARY_API_BASE && base !== BACKUP_API_BASE) primaryUnavailableUntil = Date.now() + PRIMARY_RETRY_MS;
}

function markBaseWorked(base) {
  if (base === PRIMARY_API_BASE) primaryUnavailableUntil = 0;
}

async function fetchJsonFromBase(base, path, { query, method, headers, body, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(buildUrl(base, path, query), { method, headers, body, signal: controller.signal });
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { error: text }; }
    }
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}

// Try Render first, then the Cloudflare Worker backup when Render is down,
// returns a server error, or does not answer in time.
async function fetchWithFailover(path, { query, method = 'GET', headers = {}, body, timeoutMs = 9000 } = {}) {
  const bases = availableBases();
  let lastError = null;
  for (let index = 0; index < bases.length; index += 1) {
    const base = bases[index];
    const hasNext = index < bases.length - 1;
    try {
      const result = await fetchJsonFromBase(base, path, { query, method, headers, body, timeoutMs });
      if (result.response.ok) {
        markBaseWorked(base);
        return result;
      }
      if (result.response.status >= 500 && result.response.status <= 599 && hasNext) {
        markBaseFailed(base);
        lastError = new ApiError(result.data?.error || result.data?.message || result.response.statusText || 'Request failed.', result.response.status, result.data);
        continue;
      }
      return result;
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      const networkFailure = aborted || error instanceof TypeError;
      if (networkFailure && hasNext) {
        markBaseFailed(base);
        lastError = aborted
          ? new OfflineError('The request timed out. Please try again.')
          : new OfflineError('You are offline. Saved mountain data will be used.');
        continue;
      }
      if (aborted) throw new OfflineError('The request timed out. Please try again.');
      if (isOfflineNow() || error instanceof TypeError) throw new OfflineError('You are offline. Saved mountain data will be used.');
      throw error;
    }
  }
  if (lastError) throw lastError;
  throw new ApiError('Request failed.', 503);
}

// The data and ingest routes are locked to first-party app sessions. Tokens
// last 30 minutes and are cached in sessionStorage so reloads stay fast.
let appSession = null;

function readStoredAppSession() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(APP_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || !parsed?.expiresAt || parsed.expiresAt <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function storeAppSession(session) {
  appSession = session;
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (session) sessionStorage.setItem(APP_SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(APP_SESSION_KEY);
  } catch { /* ignore */ }
}

async function getAppToken(force = false) {
  if (!force) {
    if (!appSession) appSession = readStoredAppSession();
    if (appSession && appSession.expiresAt > Date.now() + 60_000) return appSession.token;
  }
  const { response, data } = await fetchWithFailover('/app/session', {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok || !data?.token) {
    throw new ApiError(data?.error || 'Could not start a secure app session.', response.status, data);
  }
  const expiresAt = Date.now() + (Number(data.expires_in) || 1800) * 1000;
  storeAppSession({ token: data.token, expiresAt });
  return data.token;
}

export async function request(path, { method = 'GET', body, query, headers = {}, timeoutMs = 9000, auth = true, appAuth = false } = {}) {
  if (isOfflineNow()) throw new OfflineError();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = auth ? getToken() : null;
    const appToken = appAuth ? await getAppToken(attempt > 0) : null;
    const { response, data } = await fetchWithFailover(path, {
      method,
      query,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(appToken ? { 'X-Vrtiq-App-Token': appToken } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs,
    });
    if (appAuth && response.status === 401 && data?.code === 'app_token_invalid' && attempt === 0) {
      storeAppSession(null);
      continue;
    }
    if (!response.ok) {
      const message = data?.error || data?.message || response.statusText || 'Request failed.';
      throw new ApiError(message, response.status, data);
    }
    return data;
  }
  throw new ApiError('Could not start a secure app session.', 401);
}

export const api = {
  request,
  auth: {
    login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
    me: () => request('/auth/me'),
    logout: () => request('/auth/logout', { method: 'POST' }),
  },
  resorts: () => request('/resorts', { auth: false, appAuth: true }),
  contact: (payload) => request('/contact', { method: 'POST', body: payload, auth: false, timeoutMs: 15000 }),
  board: (resortIds) => request('/board', { query: { resorts: resortIds?.join(',') }, auth: false, appAuth: true }),
  trackingZones: () => request('/tracking/zones', { auth: false, appAuth: true }),
  presence: (payload) => request('/app/presence', { method: 'POST', body: payload, auth: false, appAuth: true, timeoutMs: 6000 }),
  observations: {
    batch: (observations) => request('/observations/batch', { method: 'POST', body: { observations }, auth: false, appAuth: true, timeoutMs: 12000 }),
  },
  routing: {
    recommend: (payload) => request('/routing/recommend', { method: 'POST', body: payload, auth: false, appAuth: true }),
  },
  admin: {
    resorts: () => request('/admin/resorts'),
    resort: (id) => request(`/admin/resorts/${id}`),
    snowInsight: (resortId) => request('/admin/insights/snow', { query: resortId ? { resort_id: resortId } : undefined }),
    analytics: (resortId) => request('/admin/analytics', { query: resortId ? { resort_id: resortId } : undefined }),
    liftActivity: (liftId) => request(`/admin/lifts/${liftId}/activity`),
    waitHistory: (liftId, params) => request(`/admin/lifts/${liftId}/wait-history`, { query: params }),
    refreshSnow: (resortId) => request('/admin/snow/refresh', { method: 'POST', body: { resort_id: resortId }, timeoutMs: 30000 }),
    syncRuns: (resortId) => request(`/admin/resorts/${resortId}/runs/sync`, { method: 'POST', timeoutMs: 30000 }),
    createRun: (resortId, payload) => request(`/admin/resorts/${resortId}/runs`, { method: 'POST', body: payload }),
    updateRun: (runId, payload) => request(`/admin/runs/${runId}`, { method: 'PUT', body: payload }),
    deleteRun: (runId) => request(`/admin/runs/${runId}`, { method: 'DELETE' }),
    setLiftStatus: (liftId, payload) => request(`/admin/lifts/${liftId}/status`, { method: 'POST', body: payload }),
    quickAddResort: (payload) => request('/admin/resorts/quick-add', { method: 'POST', body: payload, timeoutMs: 35000 }),
    quickAddLift: (resortId, payload) => request(`/admin/resorts/${resortId}/lifts/quick-add`, { method: 'POST', body: payload }),
    updateResort: (resortId, payload) => request(`/admin/resorts/${resortId}`, { method: 'PUT', body: payload, timeoutMs: 15000 }),
    deleteResort: (resortId) => request(`/admin/resorts/${resortId}`, { method: 'DELETE' }),
    updateLift: (liftId, payload) => request(`/admin/lifts/${liftId}`, { method: 'PUT', body: payload }),
    deleteLift: (liftId) => request(`/admin/lifts/${liftId}`, { method: 'DELETE' }),
    contactMessages: () => request('/admin/contact-messages'),
    setContactMessageRead: (id, read = true) => request(`/admin/contact-messages/${id}/read`, { method: 'POST', body: { read } }),
    users: () => request('/admin/users'),
    createUser: (payload) => request('/admin/users', { method: 'POST', body: payload }),
    updateUser: (id, payload) => request(`/admin/users/${id}`, { method: 'PATCH', body: payload }),
    deleteUser: (id) => request(`/admin/users/${id}`, { method: 'DELETE' }),
    docs: () => request('/admin/docs', { timeoutMs: 15000 }),
    apiKeys: () => request('/admin/api-keys'),
    createApiKey: (payload) => request('/admin/api-keys', { method: 'POST', body: payload }),
    revokeApiKey: (id) => request(`/admin/api-keys/${id}`, { method: 'DELETE' }),
    connections: (resortId) => request('/admin/connections', { query: resortId ? { resort_id: resortId } : undefined }),
    createConnection: (payload) => request('/admin/connections', { method: 'POST', body: payload }),
    updateConnection: (id, payload) => request(`/admin/connections/${id}`, { method: 'PUT', body: payload }),
    deleteConnection: (id) => request(`/admin/connections/${id}`, { method: 'DELETE' }),
  },
};

export { API_BASE, BACKUP_API_BASE };
