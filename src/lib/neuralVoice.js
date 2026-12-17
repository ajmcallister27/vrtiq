// Main-thread client for the offline Kokoro neural voice worker.
// The 92 MB voice model, voices, and ONNX runtime live under /voice/ and run
// fully on the device, so speech is free, private, and works without a network.

import { buildVoiceStartCue } from './cues.js';

export const NEURAL_VOICES = [
  {
    id: 'af_heart',
    name: 'Heart',
    description: 'Warm US voice · offline',
    lang: 'en-US',
  },
  {
    id: 'am_michael',
    name: 'Michael',
    description: 'Calm US voice · offline',
    lang: 'en-US',
  },
];

export const NEURAL_VOICE_ID = 'af_heart';
export const NEURAL_VOICE_KEY = `kokoro:${NEURAL_VOICE_ID}`;
export const NEURAL_VOICE = {
  provider: 'kokoro',
  id: NEURAL_VOICE_ID,
  key: NEURAL_VOICE_KEY,
  name: 'Heart',
  description: 'Warm US voice · offline',
  lang: 'en-US',
};

const MAX_MEMORY_CACHE = 48;
const CLIP_DB_NAME = 'vrtiq-voice-clips-v1';
const CLIP_STORE = 'clips';
const MAX_STORED_CLIPS = 32;
const memoryCache = new Map();
const synthesisInFlight = new Map();
let clipDbPromise = null;
const prepareInFlight = new Map();
const progressListeners = new Set();
let worker = null;
let sequence = 0;
const pending = new Map();

export function neuralVoiceById(id) {
  return NEURAL_VOICES.find((voice) => voice.id === id) || NEURAL_VOICE;
}

export function neuralVoiceOptionLabel(voice = NEURAL_VOICE) {
  return voice.description ? `${voice.name} — ${voice.description}` : voice.name;
}

export function isNeuralVoiceKey(key) {
  return typeof key === 'string' && (key.startsWith('kokoro:') || key.startsWith('piper:'));
}

export function neuralVoiceIdFromKey(key) {
  if (typeof key !== 'string') return '';
  if (key.startsWith('kokoro:')) return key.slice('kokoro:'.length);
  if (key.startsWith('piper:')) return NEURAL_VOICE_ID;
  return '';
}

export function neuralVoiceKey(id = NEURAL_VOICE_ID) {
  return id ? `kokoro:${id}` : '';
}

export function neuralSupported() {
  return typeof Worker === 'function' && typeof WebAssembly === 'object' && typeof fetch === 'function';
}

export function onNeuralVoiceProgress(listener) {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

function emitProgress(progress) {
  for (const listener of progressListeners) {
    try { listener(progress); } catch { /* ignore */ }
  }
}

function assetBaseUrl() {
  try {
    const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://localhost/';
    return new URL('voice/', new URL(import.meta.env.BASE_URL || '/', base)).href;
  } catch {
    return new URL('/voice/', 'http://localhost/').href;
  }
}

function failWorker(message) {
  for (const { reject } of pending.values()) {
    try { reject(new Error(message)); } catch { /* ignore */ }
  }
  pending.clear();
  if (worker) {
    try { worker.terminate(); } catch { /* ignore */ }
    worker = null;
  }
}

function ensureWorker() {
  if (worker) return worker;
  if (!neuralSupported()) throw new Error('This browser cannot run the offline neural voice.');
  worker = new Worker(new URL('./kokoroWorker.js', import.meta.url), { type: 'module', name: 'vrtiq-kokoro' });
  worker.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === 'progress') {
      const total = Number(data.total) || 0;
      const loaded = Number(data.loaded) || 0;
      const entry = pending.get(data.id);
      emitProgress({
        voiceId: entry?.voiceId || null,
        loaded,
        total,
        percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : (data.percent ?? null),
        ready: false,
      });
      return;
    }
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok) entry.resolve(data);
    else entry.reject(new Error(data.error || 'The offline voice failed.'));
  };
  worker.onerror = (event) => {
    failWorker(event?.message || 'The offline voice stopped unexpectedly.');
  };
  worker.onmessageerror = () => {
    failWorker('The offline voice sent an unreadable response.');
  };
  return worker;
}

function sendRequest(message, transfer = []) {
  const activeWorker = ensureWorker();
  sequence += 1;
  const id = sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, voiceId: message.voiceId || null });
    try {
      activeWorker.postMessage({ ...message, id, assetBase: assetBaseUrl() }, transfer);
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}

/** Load the model and one voice into the worker, without making a cue. */
export async function warmNeuralVoice(voiceId = NEURAL_VOICE_ID) {
  if (!neuralSupported()) return false;
  try {
    await sendRequest({ type: 'warm', voiceId });
    return true;
  } catch {
    return false;
  }
}

function rememberClip(key, blob) {
  if (memoryCache.size >= MAX_MEMORY_CACHE && !memoryCache.has(key)) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.delete(key);
  memoryCache.set(key, blob);
}

function openClipDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!clipDbPromise) {
    clipDbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(CLIP_DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(CLIP_STORE)) db.createObjectStore(CLIP_STORE);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return clipDbPromise;
}

async function readStoredClip(key) {
  const db = await openClipDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(CLIP_STORE, 'readonly').objectStore(CLIP_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result;
        if (value instanceof Blob) resolve(value);
        else if (value?.blob instanceof Blob) resolve(value.blob);
        else resolve(null);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function storeClip(key, blob) {
  const db = await openClipDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(CLIP_STORE, 'readwrite');
      tx.objectStore(CLIP_STORE).put({ blob, updatedAt: Date.now() }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  try {
    const keys = await new Promise((resolve) => {
      const request = db.transaction(CLIP_STORE, 'readonly').objectStore(CLIP_STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    });
    if (keys.length > MAX_STORED_CLIPS) {
      const remove = keys.filter((item) => item !== key).slice(0, keys.length - MAX_STORED_CLIPS);
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(CLIP_STORE, 'readwrite');
          const store = tx.objectStore(CLIP_STORE);
          for (const item of remove) store.delete(item);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch { /* the cache is optional */ }
}

function cacheClip(key, blob) {
  rememberClip(key, blob);
  storeClip(key, blob).catch(() => {});
}

/** Make a WAV clip on the device. Results are cached for later cues and visits. */
export async function synthesizeNeuralVoice(text, { voiceId = NEURAL_VOICE_ID } = {}) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Text is required.');
  const voice = neuralVoiceById(voiceId);
  const cacheKey = `${voice.id}:${clean}`;
  const cached = memoryCache.get(cacheKey);
  if (cached) {
    memoryCache.delete(cacheKey);
    memoryCache.set(cacheKey, cached);
    return cached.slice(0);
  }
  let request = synthesisInFlight.get(cacheKey);
  if (!request) {
    request = (async () => {
      const stored = await readStoredClip(cacheKey);
      if (stored) {
        rememberClip(cacheKey, stored);
        return stored;
      }
      const response = await sendRequest({ type: 'synthesize', text: clean, voiceId: voice.id });
      const blob = new Blob([response.wav], { type: 'audio/wav' });
      cacheClip(cacheKey, blob);
      return blob;
    })().finally(() => { synthesisInFlight.delete(cacheKey); });
    synthesisInFlight.set(cacheKey, request);
  }
  const blob = await request;
  return blob.slice(0);
}

export function cachedNeuralVoice(text, { voiceId = NEURAL_VOICE_ID } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  const voice = neuralVoiceById(voiceId);
  const cached = memoryCache.get(`${voice.id}:${clean}`);
  return cached ? cached.slice(0) : null;
}

/**
 * Start loading the voice as soon as the app opens, and make the start cue in
 * advance so the voice works at once when the rider turns cues on.
 */
export function prepareNeuralVoice(voiceId = NEURAL_VOICE_ID) {
  if (!neuralSupported()) return Promise.resolve(false);
  const voice = neuralVoiceById(voiceId);
  const existing = prepareInFlight.get(voice.id);
  if (existing) return existing;
  const task = (async () => {
    try {
      const warmed = await warmNeuralVoice(voice.id);
      if (!warmed) return false;
      // Make the start cue now. A failed inference means the voice is not
      // usable yet, so report an error and let the next tap retry.
      await synthesizeNeuralVoice(buildVoiceStartCue(), { voiceId: voice.id });
      emitProgress({ voiceId: voice.id, loaded: 0, total: 0, percent: 100, ready: true });
      return true;
    } catch {
      return false;
    }
  })().finally(() => { prepareInFlight.delete(voice.id); });
  prepareInFlight.set(voice.id, task);
  return task;
}

export function resetNeuralVoice() {
  memoryCache.clear();
  synthesisInFlight.clear();
  prepareInFlight.clear();
  if (worker) {
    try { worker.terminate(); } catch { /* ignore */ }
    worker = null;
  }
  pending.clear();
}
