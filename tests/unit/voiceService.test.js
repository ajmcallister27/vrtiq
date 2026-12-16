import { describe, expect, it } from 'vitest';
import { createVoiceService, FALLBACK_VOICES, pickVoiceList } from '../../backend/server/lib/voice.js';

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    headers: new Headers({ 'content-type': 'application/json' }),
  };
}

function audioResponse(bytes = [1, 2, 3, 4], status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    headers: new Headers({ 'content-type': 'audio/mpeg' }),
  };
}

function makeFetch({ voices = null, tts = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/v2/voices')) {
      if (typeof voices === 'function') return voices(url, options);
      return jsonResponse({
        voices: [
          { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', labels: { accent: 'American', description: 'Warm' } },
          { voice_id: 'non-english-voice', name: 'Deutsch', labels: { accent: 'German', gender: 'male' } },
          { voice_id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', labels: { language: 'en', description: 'Bright' } },
          { voice_id: 'extra-voice', name: 'Aiden', labels: { accent: 'British' } },
        ],
        ...(voices && typeof voices === 'object' ? voices : {}),
      });
    }
    if (String(url).includes('/v1/text-to-speech/')) {
      if (typeof tts === 'function') return tts(url, options);
      return audioResponse([9, 8, 7]);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

describe('ElevenLabs voice service', () => {
  it('reports the browser fallback when no API key is set', async () => {
    const service = createVoiceService({ apiKey: '' });
    expect(service.configured).toBe(false);
    expect(await service.getConfig()).toEqual({ provider: 'browser', configured: false, voices: [], model_id: null });
    await expect(service.synthesize({ text: 'Hello', voiceId: FALLBACK_VOICES[0].id })).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('lists English ElevenLabs voices first and caches the voice list', async () => {
    const fetchImpl = makeFetch();
    const service = createVoiceService({ apiKey: 'test-key', fetchImpl });
    const config = await service.getConfig();
    expect(config.provider).toBe('elevenlabs');
    expect(config.configured).toBe(true);
    expect(config.model_id).toBe('eleven_v4_turbo');
    expect(config.voices.map((voice) => voice.id)).toEqual([
      'JBFqnCBsd6RMkjVDRZzb',
      'cgSgspJ2msm6clMCkdW9',
      'extra-voice',
    ]);
    expect(config.voices[0]).toMatchObject({ id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', description: 'Warm' });
    expect(fetchImpl.calls).toHaveLength(1);
    expect(fetchImpl.calls[0].url).toContain('/v2/voices?page_size=100&category=premade');
    expect(fetchImpl.calls[0].options.headers['xi-api-key']).toBe('test-key');
    await service.getConfig();
    expect(fetchImpl.calls).toHaveLength(1); // voice list is cached across calls
    expect(fetchImpl.calls[0].url).toContain('/v2/voices');
  });

  it('falls back to known built-in voices when the voice list fails', async () => {
    const fetchImpl = makeFetch({ voices: () => jsonResponse({ detail: 'down' }, 503) });
    const service = createVoiceService({ apiKey: 'test-key', fetchImpl });
    const config = await service.getConfig();
    expect(config.configured).toBe(true);
    expect(config.voices.length).toBeGreaterThan(8);
    expect(config.voices[0]).toMatchObject({ id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' });
  });

  it('synthesizes speech with Eleven v4 Turbo and caches repeated cues', async () => {
    const fetchImpl = makeFetch();
    const service = createVoiceService({ apiKey: 'test-key', fetchImpl });
    const first = await service.synthesize({
      text: '  You reached the top. Take Armstrong Express next.  ',
      voiceId: 'JBFqnCBsd6RMkjVDRZzb',
      clientIp: '1.2.3.4',
    });
    expect(first.buffer.equals(Buffer.from([9, 8, 7]))).toBe(true);
    expect(first).toMatchObject({ contentType: 'audio/mpeg', cached: false, provider: 'elevenlabs', modelId: 'eleven_v4_turbo' });
    const ttsCall = fetchImpl.calls.find((call) => call.url.includes('/v1/text-to-speech/'));
    expect(ttsCall.url).toContain('/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?output_format=mp3_44100_128');
    expect(ttsCall.options.method).toBe('POST');
    expect(ttsCall.options.headers['xi-api-key']).toBe('test-key');
    const body = JSON.parse(ttsCall.options.body);
    expect(body).toMatchObject({
      text: 'You reached the top. Take Armstrong Express next.',
      model_id: 'eleven_v4_turbo',
    });
    expect(body.voice_settings).toMatchObject({ stability: 0.42, similarity_boost: 0.82, use_speaker_boost: true });

    const second = await service.synthesize({
      text: 'You reached the top. Take Armstrong Express next.',
      voiceId: 'JBFqnCBsd6RMkjVDRZzb',
      clientIp: '1.2.3.4',
    });
    expect(second.cached).toBe(true);
    expect(fetchImpl.calls.filter((call) => call.url.includes('/v1/text-to-speech/'))).toHaveLength(1);
  });

  it('rejects empty text, long text, bad voice IDs, and upstream errors', async () => {
    const fetchImpl = makeFetch({ tts: () => jsonResponse({ detail: { message: 'bad key' } }, 401) });
    const service = createVoiceService({ apiKey: 'test-key', fetchImpl });
    await expect(service.synthesize({ text: '', voiceId: 'JBFqnCBsd6RMkjVDRZzb' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.synthesize({ text: 'x'.repeat(401), voiceId: 'JBFqnCBsd6RMkjVDRZzb' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.synthesize({ text: 'Hello', voiceId: '../bad' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.synthesize({ text: 'Hello', voiceId: '' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.synthesize({ text: 'Hello', voiceId: 'JBFqnCBsd6RMkjVDRZzb' })).rejects.toMatchObject({ statusCode: 502 });
  });

  it('rate limits repeated uncached requests from one client', async () => {
    const fetchImpl = makeFetch();
    const service = createVoiceService({ apiKey: 'test-key', fetchImpl, rateMaxRequests: 2 });
    await service.synthesize({ text: 'One', voiceId: 'JBFqnCBsd6RMkjVDRZzb', clientIp: '5.6.7.8' });
    await service.synthesize({ text: 'Two', voiceId: 'JBFqnCBsd6RMkjVDRZzb', clientIp: '5.6.7.8' });
    await expect(service.synthesize({ text: 'Three', voiceId: 'JBFqnCBsd6RMkjVDRZzb', clientIp: '5.6.7.8' }))
      .rejects.toMatchObject({ statusCode: 429, retryAfterSeconds: expect.any(Number) });
    // A cached cue still plays for the same client.
    const cached = await service.synthesize({ text: 'One', voiceId: 'JBFqnCBsd6RMkjVDRZzb', clientIp: '5.6.7.8' });
    expect(cached.cached).toBe(true);
  });

  it('filters voice lists to English when English labels exist', () => {
    const voices = pickVoiceList([
      { voice_id: 'german', name: 'Klaus', labels: { accent: 'German' } },
      { voice_id: 'brit', name: 'Oliver', labels: { accent: 'British' } },
    ]);
    expect(voices.map((voice) => voice.id)).toEqual(['brit']);
  });
});
