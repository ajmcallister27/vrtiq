// Offline neural voice worker. Piper (VITS) runs locally with ONNX Runtime Web
// and the espeak-ng phonemizer. No audio or cue text leaves the device.
import * as ort from 'onnxruntime-web/wasm';
import createPiperPhonemize from '@diffusionstudio/piper-wasm/build/piper_phonemize.js';

const VOICE_ID = 'en_US-john-medium';
let ortConfigured = false;
let session = null;
let sessionVoice = null;
let modelConfig = null;
let phonemizerData = null;

function postProgress(id, loaded, total) {
  if (typeof self !== 'undefined' && id !== undefined) {
    self.postMessage({ id, type: 'progress', loaded, total });
  }
}

async function fetchWithProgress(url, id) {
  const response = await fetch(url, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`Could not load offline voice asset (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body || typeof response.body.getReader !== 'function') {
    return new Uint8Array(await response.arrayBuffer());
  }
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const now = Date.now();
    if (now - lastPost > 120) {
      lastPost = now;
      postProgress(id, loaded, total);
    }
  }
  postProgress(id, loaded, total || loaded);
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function ensureSession(assetBase, id) {
  if (!ortConfigured) {
    ort.env.logLevel = 'error';
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = `${assetBase}ort/`;
    ortConfigured = true;
  }
  if (session && sessionVoice === VOICE_ID) return;
  const configResponse = await fetch(`${assetBase}voices/${VOICE_ID}.onnx.json`, { cache: 'force-cache' });
  if (!configResponse.ok) throw new Error('Could not load the offline voice settings.');
  modelConfig = await configResponse.json();
  postProgress(id, 0, 0);
  const modelBytes = await fetchWithProgress(`${assetBase}voices/${VOICE_ID}.onnx`, id);
  session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  sessionVoice = VOICE_ID;
}

async function getPhonemizerData(assetBase) {
  if (phonemizerData) return phonemizerData;
  const response = await fetch(`${assetBase}piper_phonemize.data`, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`Could not load the offline voice data (${response.status}).`);
  const buffer = await response.arrayBuffer();
  phonemizerData = buffer;
  return buffer;
}

async function phonemize(text, assetBase) {
  const data = await getPhonemizerData(assetBase);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    (async () => {
      try {
        const module = await createPiperPhonemize({
          getPreloadedPackage: () => data,
          print: (line) => {
            try {
              const parsed = JSON.parse(String(line));
              if (Array.isArray(parsed?.phoneme_ids)) finish(parsed.phoneme_ids);
            } catch { /* piper can print non-JSON diagnostics */ }
          },
          printErr: (line) => {
            const message = String(line || '');
            if (/error|failed|cannot|unable/i.test(message)) fail(new Error(message));
          },
          locateFile: (url) => {
            if (url.endsWith('.wasm')) return `${assetBase}piper_phonemize.wasm`;
            if (url.endsWith('.data')) return `${assetBase}piper_phonemize.data`;
            return url;
          },
        });
        module.callMain([
          '-l',
          modelConfig?.espeak?.voice || 'en',
          '--input',
          JSON.stringify([{ text }]),
          '--espeak_data',
          '/espeak-ng-data',
        ]);
        if (!settled) fail(new Error('The offline voice could not read the cue text.'));
      } catch (error) {
        fail(error);
      }
    })();
  });
}

function pcmToWav(pcm, sampleRate) {
  const headerLength = 44;
  const buffer = new ArrayBuffer(headerLength + pcm.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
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
  view.setUint32(40, pcm.length * 2, true);
  let offset = headerLength;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

async function synthesize(text, assetBase, id) {
  await ensureSession(assetBase, id);
  const phonemeIds = await phonemize(text, assetBase);
  if (!Array.isArray(phonemeIds) || phonemeIds.length === 0) {
    throw new Error('The offline voice returned no speech.');
  }
  const settings = modelConfig?.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', phonemeIds, [1, phonemeIds.length]),
    input_lengths: new ort.Tensor('int64', [phonemeIds.length], [1]),
    scales: new ort.Tensor('float32', [
      Number(settings.noise_scale) || 0.667,
      Number(settings.length_scale) || 1,
      Number(settings.noise_w) || 0.8,
    ], [3]),
  };
  if (Number(modelConfig?.num_speakers) > 1) {
    feeds.sid = new ort.Tensor('int64', [0], [1]);
  }
  const outputs = await session.run(feeds);
  const pcm = outputs?.output?.data;
  if (!pcm || pcm.length === 0) throw new Error('The offline voice returned no audio.');
  return pcmToWav(pcm, Number(modelConfig?.audio?.sample_rate) || 22050);
}

self.onmessage = async (event) => {
  const { id, type, text, assetBase } = event.data || {};
  try {
    if (type === 'synthesize') {
      const wav = await synthesize(String(text || ''), assetBase, id);
      self.postMessage({ id, ok: true, wav }, [wav]);
      return;
    }
    if (type === 'warm') {
      await ensureSession(assetBase, id);
      self.postMessage({ id, ok: true });
      return;
    }
    self.postMessage({ id, ok: false, error: 'Unknown voice request.' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
