// Offline Kokoro neural voice worker (Kokoro-82M, quantized ONNX).
// All model files, voices, and runtime load from /voice/ on this site.
// No audio or cue text leaves the device.
import { KokoroTTS, env } from './kokoro.web.js';

const MODEL_ID = 'model';
const VALID_VOICES = new Set(['af_heart', 'am_michael']);
const SPEED = 1.04;

const nativeFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;
let assetBaseGlobal = '';
let ttsPromise = null;
let configuredBase = null;
// Run one model job at a time. The ONNX session is shared, and running two
// cues at once can fail or return no audio.
let jobQueue = Promise.resolve();

function enqueueJob(job) {
  const result = jobQueue.then(job, job);
  jobQueue = result.then(() => {}, () => {});
  return result;
}

function resolveLocalUrl(raw, assetBase) {
  let url;
  try {
    url = new URL(String(raw), self.location?.href || 'http://localhost/');
  } catch {
    return raw;
  }
  let relative = null;
  if (url.hostname === 'huggingface.co' || url.hostname === 'hf.co') {
    const marker = '/resolve/main/';
    const index = url.pathname.indexOf(marker);
    if (index >= 0) relative = url.pathname.slice(index + marker.length);
  } else {
    const marker = '/models/model/';
    const index = url.pathname.indexOf(marker);
    if (index >= 0) relative = url.pathname.slice(index + marker.length);
  }
  if (!relative) return String(raw);
  // Hugging Face voices live under model/voices; model files keep their path.
  return new URL(`model/${relative}`, assetBase).href;
}

if (nativeFetch) {
  globalThis.fetch = (input, init) => {
    if (typeof input === 'string' || input instanceof URL) {
      const mapped = resolveLocalUrl(String(input), assetBaseGlobal);
      return nativeFetch(mapped, init);
    }
    if (input && typeof input.url === 'string') {
      const mapped = resolveLocalUrl(input.url, assetBaseGlobal);
      if (mapped === input.url) return nativeFetch(input, init);
      return nativeFetch(new Request(mapped, input), init);
    }
    return nativeFetch(input, init);
  };
}

function toPcm16Wav(samples, sampleRate) {
  const length = samples.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length * 2, true);
  let offset = 44;
  for (let i = 0; i < length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function postProgress(id, loaded, total) {
  const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
  self.postMessage({ id, type: 'progress', loaded, total, percent });
}

async function ensureModel(assetBase, id) {
  if (configuredBase !== assetBase) {
    assetBaseGlobal = assetBase;
    configuredBase = assetBase;
    env.wasmPaths = {
      mjs: new URL('ort/ort-wasm-simd-threaded.jsep.mjs', assetBase).href,
      wasm: new URL('ort/ort-wasm-simd-threaded.jsep.wasm', assetBase).href,
    };
    ttsPromise = null;
  }
  if (ttsPromise) return ttsPromise;
  postProgress(id, 0, 0);
  let lastPercent = -1;
  ttsPromise = KokoroTTS.from_pretrained(MODEL_ID, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (progress) => {
      if (progress?.status !== 'progress') return;
      const total = Number(progress.total) || 0;
      const loaded = Number(progress.loaded) || 0;
      const percent = total > 0 ? Math.round((loaded / total) * 100) : -1;
      if (percent === lastPercent && percent % 10 !== 0) return;
      lastPercent = percent;
      postProgress(id, loaded, total);
    },
  }).catch((error) => {
    ttsPromise = null;
    throw error;
  });
  const model = await ttsPromise;
  postProgress(id, 1, 1);
  return model;
}

async function synthesize(text, voiceId, assetBase, id) {
  const model = await ensureModel(assetBase, id);
  const voice = VALID_VOICES.has(voiceId) ? voiceId : 'af_heart';
  const audio = await model.generate(String(text || '').slice(0, 600), { voice, speed: SPEED });
  if (!audio?.audio || audio.audio.length === 0) throw new Error('The offline voice returned no audio.');
  postProgress(id, 1, 1);
  return toPcm16Wav(audio.audio, audio.sampling_rate || 24000);
}

self.onmessage = (event) => {
  const { id, type, text, voiceId, assetBase } = event.data || {};
  if (type === 'synthesize') {
    enqueueJob(async () => {
      try {
        const wav = await synthesize(String(text || ''), String(voiceId || 'af_heart'), assetBase, id);
        self.postMessage({ id, ok: true, wav }, [wav]);
      } catch (error) {
        self.postMessage({ id, ok: false, error: error?.message || String(error) });
      }
    });
    return;
  }
  if (type === 'warm') {
    enqueueJob(async () => {
      try {
        await ensureModel(assetBase, id);
        const voice = VALID_VOICES.has(voiceId) ? voiceId : 'af_heart';
        try {
          const response = await globalThis.fetch(`https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/${voice}.bin`, { cache: 'force-cache' });
          if (response.ok) await response.arrayBuffer();
        } catch { /* the voice file is also fetched on the first cue */ }
        self.postMessage({ id, ok: true });
      } catch (error) {
        self.postMessage({ id, ok: false, error: error?.message || String(error) });
      }
    });
    return;
  }
  if (type) {
    self.postMessage({ id, ok: false, error: 'Unknown voice request.' });
  }
};
