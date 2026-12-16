import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openDatabase } from '../../backend/server/lib/db.js';
import { seedDatabase, SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { createApp } from '../../backend/server/app.js';

export async function createFixture({ now = new Date() } = {}) {
  let db;
  let tempDir = null;
  if (process.env.VRTIQ_TEST_DB_CLIENT === 'libsql') {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-libsql-'));
    db = await openDatabase({ url: `file:${path.join(tempDir, 'test.db')}`, runMigrations: true });
  } else {
    db = await openDatabase({ filename: ':memory:' });
  }
  await seedDatabase(db, { now });
  const app = createApp({ db, jwtSecret: 'test-secret', serveStatic: false });
  const close = async () => {
    try {
      if (typeof db.close === 'function') await db.close();
    } finally {
      if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    }
  };
  return { db, app, now, close };
}

export async function loginAs(app, account) {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: account.email, password: account.password });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${account.email}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.token;
}

export function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

export function square(lng, lat, halfLng = 0.0005, halfLat = 0.0003) {
  const west = Number((lng - halfLng).toFixed(6));
  const east = Number((lng + halfLng).toFixed(6));
  const south = Number((lat - halfLat).toFixed(6));
  const north = Number((lat + halfLat).toFixed(6));
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  };
}
