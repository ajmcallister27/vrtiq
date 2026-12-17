// Main-thread client for the offline Kokoro neural voice worker.
// The 92 MB voice model, voices, and ONNX runtime live under /voice/ and run
// fully on the device, so speech is free, private, and works without a network.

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
const memoryCache = new Map();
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
      emitProgress({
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
    pending.set(id, { resolve, reject });
    try {
      activeWorker.postMessage({ ...message, id, assetBase: assetBaseUrl() }, transfer);
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}

export async function warmNeuralVoice(voiceId = NEURAL_VOICE_ID) {
  if (!neuralSupported()) return false;
  try {
    await sendRequest({ type: 'warm', voiceId });
    emitProgress({ loaded: 0, total: 0, percent: 100, ready: true });
    return true;
  } catch {
    return false;
  }
}

/** Make a WAV clip on the device. Results are cached in memory because cues repeat. */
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
  const response = await sendRequest({ type: 'synthesize', text: clean, voiceId: voice.id });
  const blob = new Blob([response.wav], { type: 'audio/wav' });
  if (memoryCache.size >= MAX_MEMORY_CACHE) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(cacheKey, blob);
  emitProgress({ loaded: 0, total: 0, percent: 100, ready: true });
  return blob;
}

export function resetNeuralVoice() {
  memoryCache.clear();
  if (worker) {
    try { worker.terminate(); } catch { /* ignore */ }
    worker = null;
  }
  pending.clear();
}
