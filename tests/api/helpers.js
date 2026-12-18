import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openDatabase } from '../../backend/server/lib/db.js';
import { seedDatabase, SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { createApp } from '../../backend/server/app.js';

export async function createFixture({ now = new Date(), snowFetch = null, geocodeFetch = null, runsFetch = null, contactFetch = null, resendApiKey = undefined, contactEmailTo = undefined, contactEmailFrom = undefined, serveStatic = false, distDir = null } = {}) {
  let db;
  let tempDir = null;
  if (process.env.VRTIQ_TEST_DB_CLIENT === 'libsql') {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-libsql-'));
    db = await openDatabase({ url: `file:${path.join(tempDir, 'test.db')}`, runMigrations: true });
  } else {
    db = await openDatabase({ filename: ':memory:' });
  }
  await seedDatabase(db, { now });
  const app = createApp({
    db,
    jwtSecret: 'test-secret',
    serveStatic,
    ...(distDir ? { distDir } : {}),
    snowFetch,
    geocodeFetch,
    runsFetch,
    contactFetch,
    ...(resendApiKey !== undefined ? { resendApiKey } : {}),
    ...(contactEmailTo !== undefined ? { contactEmailTo } : {}),
    ...(contactEmailFrom !== undefined ? { contactEmailFrom } : {}),
  });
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

export async function getAppToken(app) {
  const response = await request(app)
    .post('/api/v1/app/session')
    .set('Origin', 'https://vrtiq.com');
  if (response.status !== 200) {
    throw new Error(`App session failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.token;
}

export function appAccess(token, extra = {}) {
  return { Origin: 'https://vrtiq.com', 'X-Vrtiq-App-Token': token, ...extra };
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

export function makeGeocodeFetch({ result = null, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (fail) throw new Error('geocoding service down');
    if (!result && /nowhere/i.test(decodeURIComponent(String(url)))) {
      return { ok: true, status: 200, json: async () => ({ results: [] }) };
    }
    const payload = (result && typeof result === 'function') ? result(url) : (result || {
      results: [{
        name: 'Crystal Ridge',
        latitude: 46.9282,
        longitude: -121.5045,
        elevation: 1340,
        timezone: 'America/Los_Angeles',
        admin1: 'Washington',
        country_code: 'US',
      }],
    });
    return { ok: true, status: 200, json: async () => payload };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

export function makeSnowApiFetch({ fail = () => false } = {}) {
  return async () => {
    if (fail()) throw new Error('weather service down');
    const now = new Date();
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const today = fmt.format(now);
    const tomorrow = fmt.format(new Date(now.getTime() + 24 * 60 * 60_000));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        timezone: 'America/Los_Angeles',
        current_units: { temperature_2m: '°F', snowfall: 'inch', snow_depth: 'ft', wind_speed_10m: 'mp/h', rain: 'inch' },
        current: {
          time: `${today}T10:00`, temperature_2m: 25, snowfall: 0.5, snow_depth: 4.0,
          weather_code: 73, wind_speed_10m: 8, wind_gusts_10m: 15, rain: 0,
        },
        hourly_units: { snowfall: 'inch' },
        hourly: { time: [`${today}T09:00`, `${today}T10:00`], snowfall: [0.5, 0.5] },
        daily_units: {
          snowfall_sum: 'inch', snow_depth_max: 'ft', temperature_2m_max: '°F',
          temperature_2m_min: '°F', wind_speed_10m_max: 'mp/h',
        },
        daily: {
          time: [today, tomorrow],
          snowfall_sum: [1.0, 2.0],
          snow_depth_max: [4.0, 4.2],
          temperature_2m_max: [27, 24],
          temperature_2m_min: [17, 14],
          wind_speed_10m_max: [10, 14],
        },
      }),
    };
  };
}
