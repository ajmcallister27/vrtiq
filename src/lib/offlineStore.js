// Offline-first storage: IndexedDB with a localStorage fallback.
// Stores cached Lift Time Board snapshots and the outbound pending_observations queue.

const DB_NAME = 'vrtiq-offline';
const DB_VERSION = 1;
const KV_STORE = 'kv';
const PENDING_STORE = 'pending_observations';
const FALLBACK_PENDING_KEY = 'vrtiq_pending_observations';
const FALLBACK_CACHE_PREFIX = 'vrtiq_board_cache_';

let dbPromise = null;

function idbAvailable() {
  return typeof indexedDB !== 'undefined';
}

function openDb() {
  if (!idbAvailable()) return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(KV_STORE)) database.createObjectStore(KV_STORE);
      if (!database.objectStoreNames.contains(PENDING_STORE)) database.createObjectStore(PENDING_STORE, { keyPath: 'local_id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

function safeParse(raw, fallback = null) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function readFallbackPending() {
  try {
    return safeParse(localStorage.getItem(FALLBACK_PENDING_KEY), []) || [];
  } catch {
    return [];
  }
}

function writeFallbackPending(list) {
  try { localStorage.setItem(FALLBACK_PENDING_KEY, JSON.stringify(list)); } catch { /* storage full */ }
}

function newLocalId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function cacheKey(resortIds) {
  return `board:${(resortIds || []).join(',')}`;
}

export async function cacheBoard(resortIds, data) {
  const key = cacheKey(resortIds);
  const record = { data, cachedAt: new Date().toISOString() };
  try {
    const database = await openDb();
    const tx = database.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).put(record, key);
    await txDone(tx);
  } catch {
    try { localStorage.setItem(FALLBACK_CACHE_PREFIX + key, JSON.stringify(record)); } catch { /* ignore */ }
  }
  return record;
}

export async function getCachedBoard(resortIds) {
  const key = cacheKey(resortIds);
  try {
    const database = await openDb();
    const tx = database.transaction(KV_STORE, 'readonly');
    const record = await requestToPromise(tx.objectStore(KV_STORE).get(key));
    if (record) return record;
  } catch {
    // fall through to localStorage
  }
  try {
    return safeParse(localStorage.getItem(FALLBACK_CACHE_PREFIX + key), null);
  } catch {
    return null;
  }
}

const LATEST_BOARD_KEY = 'board:latest';

export async function cacheLatestBoard(data) {
  const record = { data, cachedAt: new Date().toISOString() };
  try {
    const database = await openDb();
    const tx = database.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).put(record, LATEST_BOARD_KEY);
    await txDone(tx);
  } catch {
    try { localStorage.setItem(FALLBACK_CACHE_PREFIX + LATEST_BOARD_KEY, JSON.stringify(record)); } catch { /* ignore */ }
  }
  return record;
}

export async function getLatestCachedBoard() {
  try {
    const database = await openDb();
    const tx = database.transaction(KV_STORE, 'readonly');
    const record = await requestToPromise(tx.objectStore(KV_STORE).get(LATEST_BOARD_KEY));
    if (record) return record;
  } catch {
    // fall through to localStorage
  }
  try {
    return safeParse(localStorage.getItem(FALLBACK_CACHE_PREFIX + LATEST_BOARD_KEY), null);
  } catch {
    return null;
  }
}

export async function enqueuePendingObservation(observation) {
  const record = {
    local_id: newLocalId(),
    payload: observation,
    created_at: new Date().toISOString(),
  };
  try {
    const database = await openDb();
    const tx = database.transaction(PENDING_STORE, 'readwrite');
    tx.objectStore(PENDING_STORE).put(record);
    await txDone(tx);
  } catch {
    const list = readFallbackPending();
    list.push(record);
    writeFallbackPending(list);
  }
  return record;
}

export async function getPendingObservations() {
  try {
    const database = await openDb();
    const tx = database.transaction(PENDING_STORE, 'readonly');
    const records = await requestToPromise(tx.objectStore(PENDING_STORE).getAll());
    return (records || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  } catch {
    return readFallbackPending().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }
}

export async function getPendingCount() {
  const list = await getPendingObservations();
  return list.length;
}

export async function removePendingObservations(localIds) {
  const ids = new Set(localIds || []);
  if (ids.size === 0) return;
  try {
    const database = await openDb();
    const tx = database.transaction(PENDING_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_STORE);
    for (const id of ids) store.delete(id);
    await txDone(tx);
  } catch {
    writeFallbackPending(readFallbackPending().filter((record) => !ids.has(record.local_id)));
  }
}

export async function clearAllPending() {
  try {
    const database = await openDb();
    const tx = database.transaction(PENDING_STORE, 'readwrite');
    tx.objectStore(PENDING_STORE).clear();
    await txDone(tx);
  } catch {
    writeFallbackPending([]);
  }
}

export const OFFLINE_STORE_KEYS = {
  DB_NAME,
  KV_STORE,
  PENDING_STORE,
  FALLBACK_PENDING_KEY,
  FALLBACK_CACHE_PREFIX,
};
