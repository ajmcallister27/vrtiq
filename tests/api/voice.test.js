import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createFixture } from './helpers.js';

function makeElevenLabsFetch() {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/v2/voices')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          voices: [
            { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', labels: { accent: 'American', description: 'Warm narrator' } },
            { voice_id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', labels: { language: 'en', description: 'Expressive' } },
          ],
        }),
        headers: new Headers({ 'content-type': 'application/json' }),
      };
    }
    if (String(url).includes('/v1/text-to-speech/')) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => Uint8Array.from([4, 3, 2, 1]).buffer,
        headers: new Headers({ 'content-type': 'audio/mpeg' }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

describe('public voice routes', () => {
  const originalCors = process.env.CORS_ALLOWED_ORIGINS;

  afterEach(() => {
    if (originalCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = originalCors;
  });

  it('reports device voices and refuses speech when ElevenLabs is not configured', async () => {
    const fixture = await createFixture({ elevenLabsApiKey: '' });
    try {
      const config = await request(fixture.app).get('/api/v1/voice/config');
      expect(config.status).toBe(200);
      expect(config.body).toEqual({ provider: 'browser', configured: false, voices: [], model_id: null });
      const speak = await request(fixture.app)
        .post('/api/v1/voice/speak')
        .send({ text: 'You reached the top.', voice_id: 'JBFqnCBsd6RMkjVDRZzb' });
      expect(speak.status).toBe(503);
      expect(speak.body.error).toMatch(/not connected/i);
    } finally {
      await fixture.close();
    }
  });

  it('returns ElevenLabs voices and streams cached MP3 audio', async () => {
    const elevenFetch = makeElevenLabsFetch();
    const fixture = await createFixture({ elevenLabsApiKey: 'server-secret-key', elevenLabsFetch: elevenFetch });
    try {
      const config = await request(fixture.app).get('/api/v1/voice/config');
      expect(config.status).toBe(200);
      expect(config.body.provider).toBe('elevenlabs');
      expect(config.body.configured).toBe(true);
      expect(config.body.model_id).toBe('eleven_v4_turbo');
      expect(config.body.voices).toEqual([
        { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', description: 'Warm narrator' },
        { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', description: 'Expressive' },
      ]);
      // The API key never appears in a public response.
      expect(JSON.stringify(config.body)).not.toContain('server-secret-key');

      const body = { text: 'Take Armstrong Express next for a 4-minute wait.', voice_id: 'JBFqnCBsd6RMkjVDRZzb' };
      const first = await request(fixture.app).post('/api/v1/voice/speak').send(body);
      expect(first.status).toBe(200);
      expect(first.headers['content-type']).toMatch(/audio\/mpeg/);
      expect(first.headers['x-voice-provider']).toBe('elevenlabs');
      expect(first.headers['x-voice-cache']).toBe('miss');
      expect(first.body).toEqual(Buffer.from([4, 3, 2, 1]));

      const second = await request(fixture.app).post('/api/v1/voice/speak').send(body);
      expect(second.status).toBe(200);
      expect(second.headers['x-voice-cache']).toBe('hit');
      const ttsCalls = elevenFetch.calls.filter((call) => call.url.includes('/v1/text-to-speech/'));
      expect(ttsCalls).toHaveLength(1);
      expect(ttsCalls[0].options.headers['xi-api-key']).toBe('server-secret-key');

      expect((await request(fixture.app).post('/api/v1/voice/speak').send({ text: '', voice_id: 'x' })).status).toBe(400);
      expect((await request(fixture.app).post('/api/v1/voice/speak').send({ text: 'Hello', voice_id: 'bad id' })).status).toBe(400);
    } finally {
      await fixture.close();
    }
  });

  it('allows vrtiq.com, app.vrtiq.com, and native Capacitor origins through CORS', async () => {
    process.env.CORS_ALLOWED_ORIGINS = 'https://other.example';
    const fixture = await createFixture({ elevenLabsApiKey: '' });
    try {
      for (const origin of ['https://vrtiq.com', 'https://app.vrtiq.com', 'https://www.vrtiq.com', 'https://vrtiq.onrender.com', 'capacitor://localhost', 'https://localhost', 'http://localhost']) {
        const response = await request(fixture.app).get('/api/v1/voice/config').set('Origin', origin);
        expect(response.status).toBe(200);
        expect(response.headers['access-control-allow-origin']).toBe(origin);
      }
      const blocked = await request(fixture.app).get('/api/v1/voice/config').set('Origin', 'https://evil.example');
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await fixture.close();
    }
  });
});
