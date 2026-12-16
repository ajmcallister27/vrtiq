// Server-side ElevenLabs text-to-speech proxy.
// The API key never leaves the server. Cues are small and repeat often, so
// audio is cached in memory and each client has a small rate budget.

const DEFAULT_API_BASE = 'https://api.elevenlabs.io';
const DEFAULT_MODEL_ID = 'eleven_v4_turbo';
const MAX_TEXT_LENGTH = 400;
const VOICE_CACHE_MS = 60 * 60 * 1000;
const VOICE_FALLBACK_CACHE_MS = 5 * 60 * 1000;
const AUDIO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const AUDIO_CACHE_MAX_ENTRIES = 150;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 40;

// Built-in ElevenLabs voices used only if the voice list request fails.
// The live list from /v2/voices is preferred so names and IDs stay current.
export const FALLBACK_VOICES = [
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', description: 'Warm, steady narrator' },
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', description: 'Warm, expressive' },
  { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', description: 'Calm and clear' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', description: 'Deep and confident' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella', description: 'Soft and bright' },
  { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni', description: 'Friendly and upbeat' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', name: 'Josh', description: 'Young and clear' },
  { id: 'XB0fDUnXU5powFXDhCwa', name: 'Charlotte', description: 'Smooth and cheerful' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', description: 'British, clear' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily', description: 'British, warm' },
  { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian', description: 'Deep, reassuring' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice', description: 'British, crisp' },
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', description: 'Warm and friendly' },
  { id: 'bIHbv24MWmeRgasZH58o', name: 'Will', description: 'Clear and upbeat' },
  { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric', description: 'Clear and friendly' },
  { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris', description: 'Natural, relaxed' },
];

const PREFERRED_ORDER = new Map(FALLBACK_VOICES.map((voice, index) => [voice.id, index]));
const VOICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function httpError(statusCode, publicMessage, extra = {}) {
  const error = new Error(publicMessage);
  error.statusCode = statusCode;
  error.publicMessage = publicMessage;
  Object.assign(error, extra);
  return error;
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDetail(value, maxLength) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}…` : text;
}

function shapeVoice(voice) {
  const id = String(voice?.voice_id || voice?.id || '').trim();
  const name = String(voice?.name || '').trim();
  if (!id || !name || !VOICE_ID_PATTERN.test(id)) return null;
  const labels = voice.labels && typeof voice.labels === 'object' ? voice.labels : {};
  const description = cleanDetail(
    voice.description
      || labels.description
      || labels.descriptive
      || [labels.gender, labels.accent, labels.use_case].filter(Boolean).join(', '),
    90,
  );
  return {
    id,
    name: cleanDetail(name, 60),
    description,
    english: /english|american|british|australian|canadian|irish|scottish|new zeal/i.test(
      `${labels.language || ''} ${labels.accent || ''} ${voice.description || ''}`,
    ) || /^en(\b|[-_])/i.test(String(labels.language || '')),
  };
}

export function pickVoiceList(rawVoices) {
  const shaped = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawVoices) ? rawVoices : []) {
    const voice = shapeVoice(raw);
    if (!voice || seen.has(voice.id)) continue;
    seen.add(voice.id);
    shaped.push(voice);
  }
  if (shaped.length === 0) return [];
  const english = shaped.filter((voice) => voice.english);
  const pool = english.length > 0 ? english : shaped;
  pool.sort((a, b) => {
    const aPreferred = PREFERRED_ORDER.has(a.id) ? PREFERRED_ORDER.get(a.id) : 999;
    const bPreferred = PREFERRED_ORDER.has(b.id) ? PREFERRED_ORDER.get(b.id) : 999;
    if (aPreferred !== bPreferred) return aPreferred - bPreferred;
    return a.name.localeCompare(b.name);
  });
  return pool.slice(0, 18).map(({ id, name, description }) => ({ id, name, description }));
}

export function createVoiceService({
  apiKey = '',
  modelId = DEFAULT_MODEL_ID,
  apiBaseUrl = DEFAULT_API_BASE,
  fetchImpl = null,
  voiceCacheMs = VOICE_CACHE_MS,
  audioCacheTtlMs = AUDIO_CACHE_TTL_MS,
  rateWindowMs = RATE_WINDOW_MS,
  rateMaxRequests = RATE_MAX_REQUESTS,
  now = () => Date.now(),
} = {}) {
  const key = String(apiKey || '').trim();
  const baseUrl = String(apiBaseUrl || DEFAULT_API_BASE).replace(/\/+$/, '');
  const selectedModel = String(modelId || DEFAULT_MODEL_ID).trim() || DEFAULT_MODEL_ID;
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));
  const configured = Boolean(key);

  let voiceCache = null;
  let voiceCacheExpiresAt = 0;
  const audioCache = new Map();
  const rateBuckets = new Map();

  async function getVoices() {
    if (!configured) return [];
    const current = now();
    if (voiceCache && current < voiceCacheExpiresAt) return voiceCache;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      let response;
      try {
        response = await doFetch(`${baseUrl}/v2/voices?page_size=100&category=premade`, {
          method: 'GET',
          headers: { 'xi-api-key': key, Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!response?.ok) {
        if (response?.status) console.error(`[vrtiq] ElevenLabs voice list failed (${response.status})`);
        throw new Error('Voice list unavailable');
      }
      const payload = await response.json();
      const voices = pickVoiceList(payload?.voices);
      if (voices.length === 0) throw new Error('Voice list was empty');
      voiceCache = voices;
      voiceCacheExpiresAt = current + voiceCacheMs;
      return voices;
    } catch {
      // Keep serving known built-in voices if the list request fails.
      voiceCache = FALLBACK_VOICES.map(({ id, name, description }) => ({ id, name, description }));
      voiceCacheExpiresAt = current + Math.min(voiceCacheMs, VOICE_FALLBACK_CACHE_MS);
      return voiceCache;
    }
  }

  async function getConfig() {
    if (!configured) {
      return { provider: 'browser', configured: false, voices: [], model_id: null };
    }
    return {
      provider: 'elevenlabs',
      configured: true,
      voices: await getVoices(),
      model_id: selectedModel,
    };
  }

  function checkRateLimit(clientIp) {
    const client = String(clientIp || 'unknown');
    const current = now();
    const bucket = (rateBuckets.get(client) || []).filter((stamp) => current - stamp < rateWindowMs);
    if (bucket.length >= rateMaxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((rateWindowMs - (current - bucket[0])) / 1000));
      rateBuckets.set(client, bucket);
      throw httpError(429, 'Voice service is busy. Try again in a moment.', { retryAfterSeconds });
    }
    bucket.push(current);
    rateBuckets.set(client, bucket);
    if (rateBuckets.size > 1000) {
      for (const [ip, stamps] of rateBuckets) {
        if (!stamps.some((stamp) => current - stamp < rateWindowMs)) rateBuckets.delete(ip);
      }
    }
  }

  function readCache(cacheKey) {
    const entry = audioCache.get(cacheKey);
    if (!entry) return null;
    if (now() >= entry.expiresAt) {
      audioCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  function writeCache(cacheKey, value) {
    if (audioCache.size >= AUDIO_CACHE_MAX_ENTRIES) {
      const oldestKey = audioCache.keys().next().value;
      if (oldestKey !== undefined) audioCache.delete(oldestKey);
    }
    audioCache.set(cacheKey, { ...value, expiresAt: now() + audioCacheTtlMs });
  }

  async function synthesize({ text: rawText, voiceId: rawVoiceId, clientIp } = {}) {
    if (!configured) {
      throw httpError(503, 'Realistic voices are not connected yet. Using the device voice instead.');
    }
    const text = cleanText(rawText);
    if (!text) throw httpError(400, 'Text is required.');
    if (text.length > MAX_TEXT_LENGTH) {
      throw httpError(400, `Text is too long. Keep it under ${MAX_TEXT_LENGTH} characters.`);
    }
    const voiceId = String(rawVoiceId || '').trim();
    if (!voiceId) throw httpError(400, 'Choose a voice first.');
    if (!VOICE_ID_PATTERN.test(voiceId)) throw httpError(400, 'That voice is not valid.');

    const cacheKey = `${selectedModel}:${voiceId}:${text}`;
    const cached = readCache(cacheKey);
    if (cached) {
      return { buffer: cached.buffer, contentType: cached.contentType, cached: true, provider: 'elevenlabs', modelId: selectedModel };
    }

    checkRateLimit(clientIp);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await doFetch(
        `${baseUrl}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': key,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text,
            model_id: selectedModel,
            voice_settings: {
              stability: 0.42,
              similarity_boost: 0.82,
              style: 0.15,
              use_speaker_boost: true,
            },
          }),
          signal: controller.signal,
        },
      );
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw httpError(504, 'The voice service took too long. Using the device voice instead.');
      }
      throw httpError(502, 'The voice service is not reachable. Using the device voice instead.');
    } finally {
      clearTimeout(timer);
    }

    if (!response?.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        detail = payload?.detail?.message || payload?.detail?.status || payload?.detail || payload?.message || '';
      } catch { /* ignore */ }
      const upstreamStatus = Number(response?.status) || 0;
      console.error(`[vrtiq] ElevenLabs speech failed (${upstreamStatus})${detail ? `: ${cleanDetail(detail, 160)}` : ''}`);
      if (upstreamStatus === 429) {
        throw httpError(429, 'The voice service is busy. Using the device voice instead.');
      }
      if (upstreamStatus === 401 || upstreamStatus === 403) {
        throw httpError(502, 'The voice service key is not valid. Using the device voice instead.');
      }
      throw httpError(502, 'The voice service could not make audio. Using the device voice instead.');
    }

    let arrayBuffer;
    try {
      arrayBuffer = await response.arrayBuffer();
    } catch {
      throw httpError(502, 'The voice service sent no audio. Using the device voice instead.');
    }
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw httpError(502, 'The voice service sent no audio. Using the device voice instead.');
    }
    const buffer = Buffer.from(arrayBuffer);
    const contentType = response.headers?.get?.('content-type') || 'audio/mpeg';
    writeCache(cacheKey, { buffer, contentType });
    return { buffer, contentType, cached: false, provider: 'elevenlabs', modelId: selectedModel };
  }

  return { configured, modelId: selectedModel, getVoices, getConfig, synthesize };
}
