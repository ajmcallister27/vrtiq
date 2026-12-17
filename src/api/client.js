// Fetch wrapper for the vrtIQ API: base URL, timeouts, auth token, app sessions, and endpoint helpers.

import { ApiError, OfflineError, isOfflineNow } from '@/lib/deviceState';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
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
  const response = await fetch(buildUrl('/app/session'), {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.token) {
    throw new ApiError(data?.error || 'Could not start a secure app session.', response.status, data);
  }
  const expiresAt = Date.now() + (Number(data.expires_in) || 1800) * 1000;
  storeAppSession({ token: data.token, expiresAt });
  return data.token;
}

export async function request(path, { method = 'GET', body, query, headers = {}, timeoutMs = 9000, auth = true, appAuth = false } = {}) {
  if (isOfflineNow()) throw new OfflineError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = auth ? getToken() : null;
      const appToken = appAuth ? await getAppToken(attempt > 0) : null;
      let response;
      try {
        response = await fetch(buildUrl(path, query), {
          method,
          headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(appToken ? { 'X-Vrtiq-App-Token': appToken } : {}),
            ...headers,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw new OfflineError('The request timed out. Please try again.');
        if (isOfflineNow() || error instanceof TypeError) throw new OfflineError('You are offline. Saved mountain data will be used.');
        throw error;
      }

      const text = await response.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch { data = { error: text }; }
      }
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
  } finally {
    clearTimeout(timer);
  }
}

// Raw video upload with progress for the reel editor. Uses XMLHttpRequest so
// the admin page can show upload progress for large phone clips.
export function uploadReelVideo(reelId, file, onProgress) {
  const token = getToken();
  const url = buildUrl(`/admin/social/reels/${encodeURIComponent(reelId)}/video`);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.timeout = 10 * 60 * 1000;
    xhr.setRequestHeader('Authorization', `Bearer ${token || ''}`);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'clip.mp4'));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError('Upload failed. Check your connection and try again.', 0));
    xhr.ontimeout = () => reject(new ApiError('The upload took too long. Try a smaller clip or a faster connection.', 0));
    xhr.onload = () => {
      let data = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = { error: xhr.responseText }; }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(data?.error || `Upload failed (${xhr.status}).`, xhr.status, data));
    };
    xhr.send(file);
  });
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
    social: {
      posts: () => request('/admin/social/posts', { timeoutMs: 15000 }),
      createPost: (payload) => request('/admin/social/posts', { method: 'POST', body: payload }),
      updatePost: (id, payload) => request(`/admin/social/posts/${id}`, { method: 'PUT', body: payload }),
      deletePost: (id) => request(`/admin/social/posts/${id}`, { method: 'DELETE' }),
      publishNow: (id) => request(`/admin/social/posts/${id}/publish-now`, { method: 'POST', body: {} }),
      retryPost: (id) => request(`/admin/social/posts/${id}/retry`, { method: 'POST', body: {} }),
      createReel: (payload) => request('/admin/social/reels', { method: 'POST', body: payload, timeoutMs: 20000 }),
      reel: (id) => request(`/admin/social/reels/${id}`),
      uploadReelVideo,
    },
  },
};

export { API_BASE };
