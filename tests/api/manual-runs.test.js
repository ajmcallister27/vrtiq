import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { all } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { appAccess, auth, createFixture, getAppToken, loginAs } from './helpers.js';

const PAGE_URL = 'https://summitatsnoqualmie.com/alpental/mountain-report';
const REPORT_URL = 'https://summitatsnoqualmie.com/api/reportpal?resortName=ss&useReportPal=true';

function makePayload() {
  return {
    updated: '2026-12-18T08:00:00Z',
    trailsUpdated: '2026-12-18T07:45:00Z',
    facilities: {
      areas: {
        area: [
          {
            name: 'Alpental',
            lifts: {
              lift: [
                { name: 'Armstrong Express', status: 'Open', type: 'Detachable Chairlift', capacity: 4 },
                { name: 'Edelweiss Chair', status: 'Open', type: 'Chairlift', capacity: 3 },
              ],
            },
            trails: {
              trail: [
                { name: 'Adrenaline', status: 'Open', difficulty: 'expert', difficultyIcon: 'expert', groomed: true },
                { name: 'Gala', status: 'Open', difficulty: 'Freeride' },
              ],
            },
          },
        ],
      },
    },
  };
}

function makeRunsFetch() {
  return async (url) => {
    const textUrl = String(url);
    if (textUrl === PAGE_URL) {
      return {
        ok: true, status: 200, headers: new Headers(),
        text: async () => '<html><head><meta name="resortCode" content="ss"></head></html>',
      };
    }
    if (textUrl === REPORT_URL) {
      return {
        ok: true, status: 200, headers: new Headers(),
        text: async () => JSON.stringify(makePayload()),
      };
    }
    return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' };
  };
}

describe('manual runs in admin', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let adminToken;
  let westToken;
  let staffRunId;

  beforeAll(async () => {
    fixture = await createFixture({ runsFetch: makeRunsFetch() });
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
    adminToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    westToken = await loginAs(app, SEED_ACCOUNTS.snoqualmieOperator);
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('adds a staff run and shows it on the board and on the lifts that serve it', async () => {
    const created = await request(app).post('/api/v1/admin/resorts/alpental/runs').set(auth(adminToken)).send({
      name: 'Staff Glade',
      status: 'open',
      difficulty: 'double_black',
      kind: 'trail',
      groomed: true,
      length: '900 ft',
      comment: 'New clearing',
      served_lift_ids: ['chair-2'],
    });
    expect(created.status).toBe(201);
    expect(created.body.run).toMatchObject({
      name: 'Staff Glade',
      status: 'open',
      difficulty: 'double_black',
      difficulty_label: 'Expert',
      kind: 'trail',
      groomed: true,
      length: '900 ft',
      comment: 'New clearing',
      served_lift_ids: ['chair-2'],
      served_lift_keys: [],
      source: 'manual',
      area_name: 'Alpental',
    });
    staffRunId = created.body.run.id;
    expect(staffRunId).toBeTruthy();

    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(adminToken));
    expect(detail.status).toBe(200);
    const chair = detail.body.lifts.find((lift) => lift.id === 'chair-2');
    expect(chair.runs_served.map((run) => run.name)).toContain('Staff Glade');
    expect(chair).toMatchObject({ active_runs_count: 1, total_runs_count: 1 });

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.status).toBe(200);
    const resort = board.body.resorts[0];
    expect(resort.runs.items.find((run) => run.id === staffRunId)).toMatchObject({
      name: 'Staff Glade', status: 'open', source: 'manual', difficulty: 'double_black',
    });
    expect(resort.runs.summary).toEqual({ total: 1, open: 1, closed: 0, groomed: 1 });
    expect(resort.lifts.find((lift) => lift.id === 'chair-2').runs_served.map((run) => run.name)).toContain('Staff Glade');
  });

  it('edits and moves a staff run to another lift', async () => {
    const updated = await request(app).put(`/api/v1/admin/runs/${staffRunId}`).set(auth(adminToken)).send({
      name: 'Staff Glade 2',
      status: 'closed',
      comment: null,
      served_lift_ids: ['sessel'],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.run).toMatchObject({
      name: 'Staff Glade 2',
      status: 'closed',
      comment: null,
      served_lift_ids: ['sessel'],
      difficulty: 'double_black',
      difficulty_label: 'Expert',
      length: '900 ft',
      source: 'manual',
    });

    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(adminToken));
    const sessel = detail.body.lifts.find((lift) => lift.id === 'sessel');
    expect(sessel.runs_served.map((run) => run.name)).toContain('Staff Glade 2');
    expect(sessel).toMatchObject({ active_runs_count: 0, total_runs_count: 1 });

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    const resort = board.body.resorts[0];
    expect(resort.lifts.find((lift) => lift.id === 'chair-2').runs_served.map((run) => run.name)).not.toContain('Staff Glade 2');
    expect(resort.lifts.find((lift) => lift.id === 'sessel').runs_served.map((run) => run.name)).toContain('Staff Glade 2');
    expect(resort.runs.summary).toEqual({ total: 1, open: 0, closed: 1, groomed: 1 });
  });

  it('rejects bad run input and blocks other mountains', async () => {
    const send = (body) => request(app).post('/api/v1/admin/resorts/alpental/runs').set(auth(adminToken)).send(body);
    expect((await send({ name: '' })).status).toBe(400);
    expect((await send({ name: 'Bad Scale', difficulty: 'purple' })).status).toBe(400);
    expect((await send({ name: 'Bad Kind', kind: 'road' })).status).toBe(400);
    expect((await send({ name: 'Bad Lift', served_lift_ids: ['julies'] })).status).toBe(400);
    expect((await send({ name: 'Bad Groom', groomed: 'maybe' })).status).toBe(400);
    expect((await send({ name: 'staff glade 2' })).status).toBe(409);

    expect((await request(app).post('/api/v1/admin/resorts/alpental/runs').set(auth(westToken)).send({ name: 'Nope' })).status).toBe(403);
    expect((await request(app).put(`/api/v1/admin/runs/${staffRunId}`).set(auth(westToken)).send({ status: 'open' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/admin/runs/${staffRunId}`).set(auth(westToken))).status).toBe(403);
  });

  it('keeps staff runs through a website sync and merges a matching staff run', async () => {
    // Add a staff run with the same name as a run on the resort website.
    const matching = await request(app).post('/api/v1/admin/resorts/alpental/runs').set(auth(adminToken)).send({
      name: 'Adrenaline',
      status: 'closed',
      difficulty: 'black',
      served_lift_ids: ['chair-2'],
    });
    expect(matching.status).toBe(201);
    const matchingId = matching.body.run.id;

    const synced = await request(app).post('/api/v1/admin/resorts/alpental/runs/sync').set(auth(adminToken));
    expect(synced.status).toBe(200);

    const detail = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(adminToken));
    expect(detail.status).toBe(200);
    const items = detail.body.runs.items;
    expect(items.find((run) => run.id === staffRunId)).toMatchObject({
      name: 'Staff Glade 2', status: 'closed', source: 'manual', served_lift_ids: ['sessel'],
    });
    const adrenalineRuns = items.filter((run) => run.name === 'Adrenaline');
    expect(adrenalineRuns).toHaveLength(1);
    expect(adrenalineRuns[0]).toMatchObject({
      id: matchingId,
      status: 'open',
      difficulty: 'double_black',
      source: 'reportpal',
      served_lift_keys: ['edelweiss-chair'],
      served_lift_ids: [],
    });
    const gala = items.find((run) => run.name === 'Gala');
    expect(gala).toMatchObject({ difficulty: null, difficulty_label: 'Freeride', source: 'reportpal' });
    expect(await all(db, 'SELECT id FROM resort_runs WHERE resort_id = ?', 'alpental')).toHaveLength(3);

    // Editing a website run must keep its website lift links and custom label.
    const editedAdrenaline = await request(app).put(`/api/v1/admin/runs/${matchingId}`).set(auth(adminToken)).send({
      name: 'Adrenaline',
      status: 'open',
      difficulty: 'double_black',
      kind: 'trail',
      groomed: true,
      length: null,
      comment: 'Checked',
      served_lift_ids: ['sessel'],
    });
    expect(editedAdrenaline.status).toBe(200);
    expect(editedAdrenaline.body.run).toMatchObject({
      comment: 'Checked',
      source: 'reportpal',
      served_lift_keys: ['edelweiss-chair'],
      served_lift_ids: [],
    });

    const editedGala = await request(app).put(`/api/v1/admin/runs/${gala.id}`).set(auth(adminToken)).send({
      name: 'Gala',
      status: 'closed',
      kind: 'trail',
      groomed: null,
      length: null,
      comment: null,
    });
    expect(editedGala.status).toBe(200);
    expect(editedGala.body.run).toMatchObject({
      status: 'closed', difficulty: null, difficulty_label: 'Freeride',
    });

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    const resort = board.body.resorts[0];
    expect(resort.lifts.find((lift) => lift.id === 'chair-2').runs_served.map((run) => run.name)).toContain('Adrenaline');
    expect(resort.lifts.find((lift) => lift.id === 'sessel').runs_served.map((run) => run.name)).not.toContain('Adrenaline');
  });

  it('drops website runs when the source turns off but keeps staff runs', async () => {
    const saved = await request(app).put('/api/v1/admin/resorts/alpental').set(auth(adminToken))
      .send({ runs_feed_type: 'manual' });
    expect(saved.status).toBe(200);
    expect(saved.body.runs.items.map((run) => run.id)).toEqual([staffRunId]);
    expect(saved.body.runs.items[0]).toMatchObject({ name: 'Staff Glade 2', source: 'manual' });

    const deleted = await request(app).delete(`/api/v1/admin/runs/${staffRunId}`).set(auth(adminToken));
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ ok: true, id: staffRunId });
    expect((await request(app).delete(`/api/v1/admin/runs/${staffRunId}`).set(auth(adminToken))).status).toBe(404);

    const board = await request(app).get('/api/v1/board').set(appAccess(appToken)).query({ resorts: 'alpental' });
    expect(board.body.resorts[0].runs.items).toEqual([]);
  });
});
