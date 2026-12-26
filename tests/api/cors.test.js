import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { appAccess, createFixture, getAppToken } from './helpers.js';

describe('CORS policy', () => {
  it('allows vrtiq.com and native Capacitor origins through CORS', async () => {
    process.env.CORS_ALLOWED_ORIGINS = 'https://other.example';
    const fixture = await createFixture();
    try {
      const token = await getAppToken(fixture.app);
      for (const origin of ['https://vrtiq.com', 'https://www.vrtiq.com', 'https://vrtiq.onrender.com', 'https://vrtiq-api.vrtiq-backup.workers.dev', 'capacitor://localhost', 'http://localhost', 'https://localhost']) {
        const response = await request(fixture.app)
          .get('/api/v1/resorts')
          .set(appAccess(token, { Origin: origin }));
        expect(response.status, origin).toBe(200);
        expect(response.headers['access-control-allow-origin'], origin).toBe(origin);
      }
      const blocked = await request(fixture.app)
        .get('/api/v1/resorts')
        .set(appAccess(token, { Origin: 'https://evil.example' }));
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await fixture.close();
    }
  });

  it('does not expose voice routes', async () => {
    const fixture = await createFixture();
    try {
      expect((await request(fixture.app).get('/api/v1/voice/config')).status).toBe(404);
      expect((await request(fixture.app).post('/api/v1/voice/speak').send({ text: 'hello' })).status).toBe(404);
    } finally {
      await fixture.close();
    }
  });
});
