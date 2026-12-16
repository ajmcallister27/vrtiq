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
    if (error?.name === 'AbortError') throw new OfflineError('Request timed out. Using cached data if available.');
    if (isOfflineNow() || error instanceof TypeError) throw new OfflineError('Network unavailable. Using cached data if available.');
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

export const api = {
  request,
  auth: {
    login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
    me: () => request('/auth/me'),
    logout: () => request('/auth/logout', { method: 'POST' }),
  },
  resorts: () => request('/resorts', { auth: false }),
  board: (resortIds) => request('/board', { query: { resorts: resortIds?.join(',') }, auth: false }),
  widgetSummary: (resortIds) => request('/widget/summary', { query: { resorts: resortIds?.join(',') }, auth: false }),
  trackingZones: () => request('/tracking/zones', { auth: false }),
  observations: {
    batch: (observations) => request('/observations/batch', { method: 'POST', body: { observations }, auth: false, timeoutMs: 12000 }),
  },
  routing: {
    recommend: (payload) => request('/routing/recommend', { method: 'POST', body: payload, auth: false }),
  },
  sponsors: {
    impression: (id) => request(`/sponsors/${id}/impression`, { method: 'POST', body: {}, auth: false }),
    click: (id) => request(`/sponsors/${id}/click`, { method: 'POST', body: {}, auth: false }),
  },
  seedTokens: {
    validate: (tokenCode) => request('/seed-tokens/validate', { method: 'POST', body: { token_code: tokenCode }, auth: false }),
  },
  simulator: {
    staleness: (payload) => request('/simulator/staleness', { method: 'POST', body: payload, auth: false }),
  },
  admin: {
    resorts: () => request('/admin/resorts'),
    resort: (id) => request(`/admin/resorts/${id}`),
    createResort: (body) => request('/admin/resorts', { method: 'POST', body }),
    bulkImport: (bundle) => request('/admin/resorts/bulk-import', { method: 'POST', body: bundle }),
    updateResort: (id, body) => request(`/admin/resorts/${id}`, { method: 'PUT', body }),
    deleteResort: (id) => request(`/admin/resorts/${id}`, { method: 'DELETE' }),
    createLift: (resortId, body) => request(`/admin/resorts/${resortId}/lifts`, { method: 'POST', body }),
    updateLift: (liftId, body) => request(`/admin/lifts/${liftId}`, { method: 'PUT', body }),
    deleteLift: (liftId) => request(`/admin/lifts/${liftId}`, { method: 'DELETE' }),
    saveCurves: (liftId, payload) => request(`/admin/lifts/${liftId}/curves`, { method: 'PUT', body: payload }),
    setLiftStatus: (liftId, payload) => request(`/admin/lifts/${liftId}/status`, { method: 'POST', body: payload }),
    updateSnow: (resortId, body) => request(`/admin/resorts/${resortId}/snow`, { method: 'PUT', body }),
    testFeed: (resortId, payload = {}) => request(`/admin/resorts/${resortId}/feed/test`, { method: 'POST', body: payload }),
    rotateRfid: (resortId) => request(`/admin/resorts/${resortId}/rfid-key/rotate`, { method: 'POST', body: {} }),
    seedTokens: (resortId) => request(`/admin/resorts/${resortId}/seed-tokens`),
    createSeedToken: (resortId, body) => request(`/admin/resorts/${resortId}/seed-tokens`, { method: 'POST', body }),
    updateSeedToken: (tokenId, body) => request(`/admin/seed-tokens/${tokenId}`, { method: 'PUT', body }),
    deleteSeedToken: (tokenId) => request(`/admin/seed-tokens/${tokenId}`, { method: 'DELETE' }),
    sponsors: (resortId) => request(`/admin/resorts/${resortId}/sponsors`),
    createSponsor: (resortId, body) => request(`/admin/resorts/${resortId}/sponsors`, { method: 'POST', body }),
    updateSponsor: (sponsorId, body) => request(`/admin/sponsors/${sponsorId}`, { method: 'PUT', body }),
    deleteSponsor: (sponsorId) => request(`/admin/sponsors/${sponsorId}`, { method: 'DELETE' }),
    telemetryHealth: (resortId) => request('/admin/telemetry/health', { query: resortId ? { resort_id: resortId } : undefined }),
  },
  b2b: {
    resorts: () => request('/b2b/resorts'),
    overview: (resortId) => request('/b2b/overview', { query: resortId ? { resort_id: resortId } : undefined }),
  },
};

export { API_BASE };
