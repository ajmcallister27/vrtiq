import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { appAccess, auth, createFixture, getAppToken, loginAs } from './helpers.js';

const PAGE_URL = 'https://summitatsnoqualmie.com/alpental/mountain-report';
const REPORT_URL = 'https://summitatsnoqualmie.com/api/reportpal?resortName=ss&useReportPal=true';

function makePayload({ version = 1 } = {}) {
  const trails = version === 1
    ? [
      {
        name: 'Adrenaline', status: 'Open', difficulty: 'expert', difficultyIcon: 'expert', groomed: true,
        nightStatus: 'Open', snowMaking: false, uphill: null, type: 'Backcountry', length: '1200 ft',
        comment: 'Steep chute', featureIcons: ['groomed', 'lighting'], statusIcon: 'open',
      },
      { name: 'Gala', status: 'Closed', difficulty: 'intermediate', difficultyIcon: 'intermediate', groomed: false, nightStatus: 'Closed' },
      { name: 'St. Bernard', status: 'Open', difficulty: 'novice', difficultyIcon: 'novice', groomed: false, nightStatus: 'Closed' },
    ]
    : [
      { name: 'Adrenaline', status: 'Closed', difficulty: 'expert', difficultyIcon: 'expert', groomed: false, nightStatus: 'Closed' },
      { name: 'Nash Chute', status: 'Open', difficulty: 'advanced', difficultyIcon: 'advanced', groomed: true, nightStatus: 'Closed' },
    ];
  return {
    updated: '2026-12-18T08:00:00Z',
    trailsUpdated: version === 1 ? '2026-12-18T07:45:00Z' : '2026-12-18T08:30:00Z',
    facilities: {
      areas: {
        area: [
          {
            name: 'Alpental',
            lifts: {
              lift: [
                { name: 'Alpental Magic', status: 'Open', type: 'Magic Carpet', capacity: 0, liftIcon: 'magic-carpet', featureIcons: [], comment: 'Beginner carpet' },
                { name: 'Armstrong Express', status: version === 1 ? 'Open' : 'Closed', type: 'Detachable Chairlift', capacity: 4, liftIcon: 'chairlift', featureIcons: ['highspeed'], openTime: version === 1 ? '09:00' : null, closeTime: version === 1 ? '16:00' : null },
                { name: 'Edelweiss Chair', status: 'Closed', type: 'Chairlift', capacity: 3, liftIcon: 'chairlift', featureIcons: [] },
                { name: 'Sessel Chair', status: 'Open', type: 'Chairlift', capacity: 3, liftIcon: 'chairlift', featureIcons: [], openTime: '09:00', closeTime: '16:00' },
              ],
            },
            trails: { trail: trails },
            nonDesignatedTrails: {
              trail: [{ name: 'Powder Bowl', status: 'Closed', difficulty: null, difficultyIcon: null, groomed: null }],
            },
            freestyleTerrain: {
              parks: {
                park: [{
                  name: 'Central Park', status: 'Open', difficulty: null, difficultyIcon: 'terrain-park',
                  jibsOpen: 'Yes', jumpsOpen: 'No', snowFeaturesOpen: true, size: 'Large',
                }],
              },
              pipes: { pipe: [{ name: 'Halfpipe', status: 'Open', difficultyIcon: 'terrain-park' }] },
            },
            gates: { gate: [{ name: 'Brownie Bowl Gate', status: 'Closed', difficulty: 'Gate' }] },
          },
          {
            name: 'Summit West',
            lifts: { lift: [{ name: 'Dodge Ridge Chair', status: 'Closed', type: 'Chairlift', capacity: 2 }] },
            trails: { trail: [{ name: 'Big Bill', status: 'Closed', difficulty: 'advanced' }] },
          },
        ],
      },
    },
  };
}

function makeRunsFetch() {
  const state = { pageFail: false, reportFail: false, version: 1 };
  const calls = [];
  const fetchImpl = async (url) => {
    const textUrl = String(url);
    calls.push(textUrl);
    if (state.pageFail) throw new Error('website down');
    if (textUrl === PAGE_URL) {
      return {
        ok: true, status: 200, headers: new Headers(),
        text: async () => '<html><head><meta name="resortCode" content="ss"></head></html>',
      };
    }
    if (textUrl === REPORT_URL) {
      if (state.reportFail) {
        return { ok: false, status: 503, headers: new Headers(), text: async () => 'unavailable' };
      }
      return {
        ok: true, status: 200, headers: new Headers(),
        text: async () => JSON.stringify(makePayload({ version: state.version })),
      };
    }
    return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' };
  };
  fetchImpl.calls = calls;
  fetchImpl.state = state;
  return fetchImpl;
}

describe('open runs from the resort website', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let adminToken;
  const runsFetch = makeRunsFetch();

  beforeAll(async () => {
    fixture = await createFixture({ runsFetch });
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
    adminToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('seeds a runs source for each Summit mountain and validates runs settings', async () => {
    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(adminToken));
    expect(detail.status).toBe(200);
    expect(detail.body.resort).toMatchObject({
      runs_feed_type: 'reportpal',
      runs_feed_url: PAGE_URL,
      runs_feed_area: 'Alpental',
    });
    expect(detail.body.runs).toMatchObject({
      source_type: 'reportpal', area: 'Alpental', status: 'pending', synced_at: null,
      summary: { total: 0, open: 0, closed: 0, groomed: 0 }, items: [],
    });

    const badType = await request(app).put('/api/v1/admin/resorts/alpental').set(auth(adminToken))
      .send({ runs_feed_type: 'wiki' });
    expect(badType.status).toBe(400);
    expect(badType.body.error).toMatch(/runs_feed_type/);

    const missingArea = await request(app).put('/api/v1/admin/resorts/alpental').set(auth(adminToken))
      .send({ runs_feed_type: 'reportpal', runs_feed_url: PAGE_URL, runs_feed_area: '' });
    expect(missingArea.status).toBe(400);
    expect(missingArea.body.error).toMatch(/runs_feed_area/);

    const badUrl = await request(app).put('/api/v1/admin/resorts/alpental').set(auth(adminToken))
      .send({ runs_feed_type: 'reportpal', runs_feed_url: 'javascript:alert(1)', runs_feed_area: 'Alpental' });
    expect(badUrl.status).toBe(400);
  });

  it('scrapes the report page, stores every run field, and returns runs on the board', async () => {
    const unauth = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync');
    expect(unauth.status).toBe(401);

    const synced = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    expect(synced.status).toBe(200);
    expect(synced.body.ok).toBe(true);
    expect(runsFetch.calls).toContain(PAGE_URL);
    expect(runsFetch.calls).toContain(REPORT_URL);
    expect(synced.body.runs).toMatchObject({
      source_type: 'reportpal',
      source_url: PAGE_URL,
      area: 'Alpental',
      status: 'ok',
      source_updated_at: '2026-12-18T07:45:00Z',
      summary: { total: 6, open: 4, closed: 2, groomed: 1 },
      error: null,
    });
    expect(synced.body.runs.synced_at).toBeTruthy();
    const adrenaline = synced.body.runs.items.find((run) => run.name === 'Adrenaline');
    expect(adrenaline).toMatchObject({
      kind: 'trail', status: 'open', difficulty: 'double_black', difficulty_label: 'Expert',
      groomed: true, night_status: 'Open', snow_making: 'No', uphill: null, run_type: 'Backcountry',
      length: '1200 ft', comment: 'Steep chute', features: ['groomed', 'lighting'],
      details: { statusIcon: 'open', source_difficulty: 'expert' },
      area_name: 'Alpental', source_updated_at: '2026-12-18T07:45:00Z',
    });
    expect(synced.body.runs.items.find((run) => run.name === 'Central Park')).toMatchObject({
      kind: 'terrain_park', status: 'open', difficulty: 'terrain_park', difficulty_label: 'Terrain park',
      details: { jibsOpen: 'Yes', jumpsOpen: 'No', snowFeaturesOpen: true, size: 'Large' },
    });
    expect(synced.body.runs.items.some((run) => run.name === 'Brownie Bowl Gate')).toBe(false);
    expect(synced.body.runs.items.find((run) => run.name === 'Adrenaline').served_lift_keys).toEqual(['edelweiss-chair']);
    expect(synced.body.runs.items.find((run) => run.name === 'Gala').served_lift_keys).toEqual(['sessel-chair']);
    expect(synced.body.runs.items.find((run) => run.name === 'St. Bernard').served_lift_keys).toEqual(['alpental-magic', 'st-bernard-chair']);
    expect(await all(db, 'SELECT id, run_key FROM resort_runs WHERE resort_id = ?', 'alpental')).toHaveLength(6);

    expect(synced.body.report_lifts.summary).toEqual({ total: 4, open: 3, closed: 1, magic_carpets: 1 });
    expect(synced.body.created_lifts).toBe(1);
    const magic = synced.body.report_lifts.items.find((lift) => lift.name === 'Alpental Magic');
    expect(magic).toMatchObject({
      lift_key: 'alpental-magic', lift_id: 'alpental-magic', lift_type: 'magic_carpet',
      status: 'open', capacity: 0, lift_icon: 'magic-carpet', comment: 'Beginner carpet',
    });
    expect(await all(db, 'SELECT id, lift_type FROM lifts WHERE resort_id = ? ORDER BY id', 'alpental')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'alpental-magic', lift_type: 'magic_carpet' }),
    ]));
    expect(await all(db, 'SELECT id FROM resort_lifts WHERE resort_id = ?', 'alpental')).toHaveLength(4);

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.status).toBe(200);
    const resort = board.body.resorts[0];
    expect(resort.runs.source_type).toBe('reportpal');
    expect(resort.runs.source_url).toBe(PAGE_URL);
    expect(resort.runs.status).toBe('ok');
    expect(resort.runs.error).toBeUndefined();
    expect(resort.runs.summary).toEqual({ total: 6, open: 4, closed: 2, groomed: 1 });
    expect(resort.summary.open_runs_count).toBe(4);
    expect(resort.summary.total_runs_count).toBe(6);
    expect(resort.summary.total_lifts_count).toBe(6);
    const magicLift = resort.lifts.find((lift) => lift.id === 'alpental-magic');
    expect(magicLift).toMatchObject({ name: 'Alpental Magic', lift_type: 'magic_carpet', status: 'open', schedule: null });
    expect(magicLift.runs_served.map((run) => run.name)).toEqual(['St. Bernard']);
    expect(resort.lifts.find((lift) => lift.id === 'chair-2').runs_served.map((run) => run.name)).toEqual(expect.arrayContaining(['Adrenaline', 'Powder Bowl']));
    expect(resort.lifts.find((lift) => lift.id === 'sessel').runs_served.map((run) => run.name)).toEqual(['Gala']);
    // The resort report sets open/closed status and daily hours for app lifts.
    expect(resort.lifts.find((lift) => lift.id === 'armstrong-express')).toMatchObject({
      status: 'open', declared_status: 'open', status_source: 'declared',
      schedule: { opens_at: '09:00', closes_at: '16:00', night_status: null },
    });
    expect(resort.lifts.find((lift) => lift.id === 'chair-2')).toMatchObject({
      status: 'closed', declared_status: 'closed', status_source: 'declared',
    });
    expect(resort.lifts.find((lift) => lift.id === 'sessel')).toMatchObject({
      status: 'open', declared_status: 'open', status_source: 'declared',
    });
    expect(resort.summary.runs_updated_at).toBe('2026-12-18T07:45:00Z');
    expect(resort.runs.items.find((run) => run.name === 'Halfpipe')).toMatchObject({
      kind: 'pipe', status: 'open', difficulty: 'terrain_park',
    });
    expect(resort.runs.items.find((run) => run.name === 'Powder Bowl')).toMatchObject({
      kind: 'non_designated_trail', status: 'closed',
    });
  });

  it('updates runs on resync, removes runs that leave the report, and keeps run ids', async () => {
    const before = await all(db, "SELECT id FROM resort_runs WHERE resort_id = 'alpental' AND name = 'Adrenaline'");
    await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    runsFetch.state.version = 2;
    const synced = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    expect(synced.status).toBe(200);
    expect(synced.body.runs.summary).toEqual({ total: 5, open: 3, closed: 2, groomed: 1 });
    expect(synced.body.runs.source_updated_at).toBe('2026-12-18T08:30:00Z');
    const adrenaline = synced.body.runs.items.find((run) => run.name === 'Adrenaline');
    expect(adrenaline.id).toBe(before[0].id);
    expect(adrenaline).toMatchObject({ status: 'closed', groomed: false });
    expect(synced.body.runs.items.find((run) => run.name === 'Nash Chute')).toMatchObject({
      status: 'open', difficulty: 'black', difficulty_label: 'Advanced',
    });
    expect(synced.body.runs.items.some((run) => run.name === 'Gala')).toBe(false);
    expect(synced.body.created_lifts).toBe(0);
    expect(synced.body.runs.items.find((run) => run.name === 'Adrenaline').served_lift_keys).toEqual(['edelweiss-chair']);
    expect(synced.body.runs.items.find((run) => run.name === 'Nash Chute').served_lift_keys).toEqual([]);
    expect(await all(db, 'SELECT id FROM lifts WHERE id = ?', 'alpental-magic')).toHaveLength(1);
    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    const armstrong = board.body.resorts[0].lifts.find((lift) => lift.id === 'armstrong-express');
    expect(armstrong).toMatchObject({ status: 'closed', declared_status: 'closed', status_source: 'declared', schedule: null });
  });

  it('keeps the last good runs when a sync fails and marks the report stale', async () => {
    runsFetch.state.reportFail = true;
    const failed = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatch(/HTTP 503/);
    runsFetch.state.reportFail = false;

    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(adminToken));
    expect(detail.status).toBe(200);
    expect(detail.body.runs.status).toBe('stale');
    expect(detail.body.runs.error).toMatch(/HTTP 503/);
    expect(detail.body.runs.summary.total).toBe(5);

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.body.resorts[0].runs.status).toBe('stale');
    expect(board.body.resorts[0].runs.summary.total).toBe(5);
  });

  it('clears runs when the source is switched to manual and rejects manual sync', async () => {
    const saved = await request(app).put('/api/v1/admin/resorts/alpental').set(auth(adminToken))
      .send({ runs_feed_type: 'manual' });
    expect(saved.status).toBe(200);
    expect(saved.body.runs).toMatchObject({
      source_type: 'manual', status: 'not_configured', synced_at: null,
      summary: { total: 0, open: 0, closed: 0, groomed: 0 }, items: [],
    });
    expect(await all(db, 'SELECT id FROM resort_runs WHERE resort_id = ?', 'alpental')).toHaveLength(0);
    expect(await all(db, 'SELECT id FROM resort_lifts WHERE resort_id = ?', 'alpental')).toHaveLength(0);

    const sync = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatch(/No runs source/);

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.body.resorts[0].runs.status).toBe('not_configured');
    expect(board.body.resorts[0].runs.items).toEqual([]);
  });
});
