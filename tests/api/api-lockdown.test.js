// Tests: API lockdown with first-party app sessions, issued API keys, and internal docs.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { signToken } from '../../backend/server/lib/auth.js';
import { auth, createFixture, loginAs } from './helpers.js';

describe('API lockdown, app sessions, and issued API keys', () => {
  let fixture;
  let { app } = {};
  let superToken;
  let operatorToken;

  beforeAll(async () => {
    fixture = await createFixture();
    app = fixture.app;
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    operatorToken = await loginAs(app, SEED_ACCOUNTS.alpentalOperator);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('blocks direct public access to data and ingest routes', async () => {
    const checks = [
      ['get', '/api/v1/resorts'],
      ['get', '/api/v1/board'],
      ['get', '/api/v1/widget/summary'],
      ['get', '/api/v1/tracking/zones'],
      ['post', '/api/v1/app/presence'],
      ['post', '/api/v1/observations/batch'],
      ['post', '/api/v1/routing/recommend'],
    ];
    for (const [method, path] of checks) {
      const response = await request(app)[method](path).send(method === 'post' ? {} : undefined);
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.body.code, `${method} ${path}`).toBe('api_access_required');
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  });

  it('issues short-lived app tokens only to first-party origins', async () => {
    const noOrigin = await request(app).post('/api/v1/app/session');
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.code).toBe('first_party_only');

    const evil = await request(app).post('/api/v1/app/session').set('Origin', 'https://evil.example');
    expect(evil.status).toBe(403);

    const sameOrigin = await request(app)
      .post('/api/v1/app/session')
      .set('Host', 'preview.example')
      .set('Origin', 'https://preview.example');
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.body.token_type).toBe('app');

    const previousAllowedOrigins = process.env.APP_SESSION_ALLOWED_ORIGINS;
    process.env.APP_SESSION_ALLOWED_ORIGINS = 'https://preview.example';
    try {
      const allowed = await request(app).post('/api/v1/app/session').set('Origin', 'https://preview.example');
      expect(allowed.status).toBe(200);
      expect(allowed.body.token_type).toBe('app');
    } finally {
      if (previousAllowedOrigins === undefined) delete process.env.APP_SESSION_ALLOWED_ORIGINS;
      else process.env.APP_SESSION_ALLOWED_ORIGINS = previousAllowedOrigins;
    }

    for (const origin of ['https://vrtiq.com', 'https://vrtiq.onrender.com', 'https://vrtiq-api.vrtiq-backup.workers.dev', 'https://localhost', 'capacitor://localhost']) {
      const session = await request(app).post('/api/v1/app/session').set('Origin', origin);
      expect(session.status, origin).toBe(200);
      expect(session.body.token_type).toBe('app');
      expect(session.body.expires_in).toBeGreaterThan(0);
      expect(session.body.token.split('.')).toHaveLength(3);
      const board = await request(app)
        .get('/api/v1/board')
        .query({ resorts: 'alpental' })
        .set('X-Vrtiq-App-Token', session.body.token);
      expect(board.status, origin).toBe(200);
      expect(board.body.resorts[0].id).toBe('alpental');
    }

    const valid = (await request(app).post('/api/v1/app/session').set('Origin', 'https://vrtiq.com')).body.token;
    const tampered = await request(app).get('/api/v1/board').set('X-Vrtiq-App-Token', `${valid.slice(0, -2)}xx`);
    expect(tampered.status).toBe(401);
    expect(tampered.body.code).toBe('app_token_invalid');

    const expired = signToken({ scope: 'app', aud: 'vrtiq-app' }, 'test-secret', -60);
    expect((await request(app).get('/api/v1/board').set('X-Vrtiq-App-Token', expired)).status).toBe(401);

    // An app token is not a staff token and cannot open admin routes.
    expect((await request(app).get('/api/v1/admin/resorts').set('X-Vrtiq-App-Token', valid)).status).toBe(401);
  });

  it('lets super admins create scoped API keys, enforces plans and rate limits, and revokes them', async () => {
    const forbidden = await request(app)
      .post('/api/v1/admin/api-keys')
      .set(auth(operatorToken))
      .send({ name: 'Operator key' });
    expect(forbidden.status).toBe(403);

    const created = await request(app)
      .post('/api/v1/admin/api-keys')
      .set(auth(superToken))
      .send({ name: 'Partner read key', plan: 'paid', scopes: ['read'], rate_limit_per_minute: 2, expires_in_days: 30 });
    expect(created.status).toBe(201);
    expect(created.body.api_key).toMatch(/^vrtiq_live_[a-f0-9]{48}$/);
    expect(created.body.client).toMatchObject({ name: 'Partner read key', plan: 'paid', scopes: ['read'], rate_limit_per_minute: 2, is_active: true });
    expect(JSON.stringify(created.body.client)).not.toContain(created.body.api_key);

    const key = created.body.api_key;
    const board = await request(app).get('/api/v1/board').query({ resorts: 'alpental' }).set('X-API-Key', key);
    expect(board.status).toBe(200);
    expect(board.body.resorts[0].id).toBe('alpental');

    // Read-only keys cannot submit telemetry.
    const deniedIngest = await request(app)
      .post('/api/v1/observations/batch')
      .set('X-API-Key', key)
      .send({ observations: [] });
    expect(deniedIngest.status).toBe(403);
    expect(deniedIngest.body.code).toBe('api_scope_denied');

    // The third request in one minute is rate limited.
    const second = await request(app).get('/api/v1/resorts').set('X-API-Key', key);
    expect(second.status).toBe(200);
    const limited = await request(app).get('/api/v1/resorts').set('X-API-Key', key);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('rate_limited');
    expect(limited.headers['retry-after']).toBeTruthy();

    // API keys cannot sign in to staff routes.
    expect((await request(app).get('/api/v1/admin/resorts').set('X-API-Key', key)).status).toBe(401);

    const list = await request(app).get('/api/v1/admin/api-keys').set(auth(superToken));
    expect(list.status).toBe(200);
    expect(list.body.clients).toHaveLength(1);
    expect(list.body.clients[0].key_hash).toBeUndefined();
    expect(list.body.scopes).toEqual(['read', 'ingest']);

    const revoked = await request(app).delete(`/api/v1/admin/api-keys/${created.body.client.id}`).set(auth(superToken));
    expect(revoked.status).toBe(200);
    expect(revoked.body.client.is_active).toBe(false);
    expect((await request(app).get('/api/v1/resorts').set('X-API-Key', key)).status).toBe(401);

    // An ingest key can submit observations, and a Bearer key also works.
    const ingestCreated = await request(app)
      .post('/api/v1/admin/api-keys')
      .set(auth(superToken))
      .send({ name: 'Telemetry key', scopes: ['ingest'] });
    expect(ingestCreated.status).toBe(201);
    const ingestKey = ingestCreated.body.api_key;
    const ingest = await request(app)
      .post('/api/v1/observations/batch')
      .set('Authorization', `Bearer ${ingestKey}`)
      .send({
        observations: [{
          lift_id: 'armstrong-express',
          observed_at_utc: new Date(Date.now() - 60_000).toISOString(),
          wait_seconds: 300,
          source: 'passive_geofence',
        }],
      });
    expect(ingest.status).toBe(200);
    expect(ingest.body.accepted).toBe(1);

    const invalid = await request(app).get('/api/v1/resorts').set('X-API-Key', 'vrtiq_live_not-a-real-key');
    expect(invalid.status).toBe(401);
    expect(invalid.body.code).toBe('api_key_invalid');
  });

  it('keeps docs and the OpenAPI spec behind super-admin auth', async () => {
    expect((await request(app).get('/api/v1/admin/docs')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/docs').set(auth(operatorToken))).status).toBe(403);

    const docs = await request(app).get('/api/v1/admin/docs').set(auth(superToken));
    expect(docs.status).toBe(200);
    expect(docs.headers['cache-control']).toContain('no-store');
    expect(docs.body.title).toBeTruthy();
    expect(docs.body.markdown).toContain('# vrtIQ documentation');
    expect(docs.body.html).toContain('Quick start');
    expect(docs.body.openapi.openapi).toBe('3.1.0');
    expect(docs.body.openapi.paths['/api/v1/app/session']).toBeTruthy();
    expect(docs.body.openapi.components.securitySchemes.AppToken).toBeTruthy();
    expect(docs.body.openapi.components.securitySchemes.ApiKey).toBeTruthy();
    expect(docs.body.openapi.paths['/api/v1/board'].get.security).toEqual(expect.arrayContaining([
      { AppToken: [] },
      { ApiKey: [] },
    ]));
  });
});
