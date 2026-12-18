import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { run } from '../../backend/server/lib/db.js';
import { auth, createFixture, loginAs, makeSnowApiFetch, getAppToken, appAccess } from './helpers.js';

describe('admin access levels and next-lift connections', () => {
  let fixture;
  let { db, app } = {};
  let appToken;
  let superToken;
  let superUser;

  beforeAll(async () => {
    fixture = await createFixture({ snowFetch: makeSnowApiFetch() });
    db = fixture.db;
    app = fixture.app;
    appToken = await getAppToken(app);
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    const me = await request(app).get('/api/v1/auth/me').set(auth(superToken));
    superUser = me.body.user;
  });

  afterAll(async () => {
    await fixture.close();
  });

  async function createAccount({ email, password = 'test-pass-2026', access_level, assigned_resort_id = null }) {
    const response = await request(app)
      .post('/api/v1/admin/users')
      .set(auth(superToken))
      .send({ email, password, access_level, assigned_resort_id });
    expect(response.status).toBe(201);
    return response.body.user;
  }

  it('lists admin accounts with access levels and seeds the default super admin', async () => {
    expect(superUser.access_level).toBe('super_admin');
    expect(superUser.capabilities.manage_admins).toBe(true);
    const list = await request(app).get('/api/v1/admin/users').set(auth(superToken));
    expect(list.status).toBe(200);
    expect(list.body.access_levels.map((level) => level.value)).toEqual(['super_admin', 'manager', 'operator', 'viewer']);
    expect(list.body.users.map((user) => user.email)).toEqual(expect.arrayContaining([
      SEED_ACCOUNTS.superAdmin.email,
      SEED_ACCOUNTS.alpentalOperator.email,
      SEED_ACCOUNTS.snoqualmieOperator.email,
    ]));
    expect(list.body.users.find((user) => user.email === SEED_ACCOUNTS.alpentalOperator.email).access_level).toBe('manager');
    expect(list.body.users.find((user) => user.email === SEED_ACCOUNTS.superAdmin.email).access_level).toBe('super_admin');
  });

  it('validates new admin accounts and protects super admin access', async () => {
    const missingResort = await request(app).post('/api/v1/admin/users').set(auth(superToken)).send({
      email: 'noresort@alpental.com', password: 'test-pass-2026', access_level: 'manager',
    });
    expect(missingResort.status).toBe(400);
    const shortPassword = await request(app).post('/api/v1/admin/users').set(auth(superToken)).send({
      email: 'short@alpental.com', password: 'short', access_level: 'viewer', assigned_resort_id: 'alpental',
    });
    expect(shortPassword.status).toBe(400);
    const badLevel = await request(app).post('/api/v1/admin/users').set(auth(superToken)).send({
      email: 'badlevel@alpental.com', password: 'test-pass-2026', access_level: 'owner', assigned_resort_id: 'alpental',
    });
    expect(badLevel.status).toBe(400);
    const selfDemote = await request(app).patch(`/api/v1/admin/users/${superUser.id}`).set(auth(superToken)).send({
      access_level: 'manager', assigned_resort_id: 'alpental',
    });
    expect(selfDemote.status).toBe(400);
    const selfDelete = await request(app).delete(`/api/v1/admin/users/${superUser.id}`).set(auth(superToken));
    expect(selfDelete.status).toBe(400);
  });

  it('enforces manager, operator, and viewer capabilities end to end', async () => {
    await createAccount({ email: 'manager@alpental.com', access_level: 'manager', assigned_resort_id: 'alpental' });
    await createAccount({ email: 'liftops@alpental.com', access_level: 'operator', assigned_resort_id: 'alpental' });
    await createAccount({ email: 'viewer@alpental.com', access_level: 'viewer', assigned_resort_id: 'alpental' });

    const managerToken = await loginAs(app, { email: 'manager@alpental.com', password: 'test-pass-2026' });
    const operatorToken = await loginAs(app, { email: 'liftops@alpental.com', password: 'test-pass-2026' });
    const viewerToken = await loginAs(app, { email: 'viewer@alpental.com', password: 'test-pass-2026' });

    for (const token of [managerToken, operatorToken, viewerToken]) {
      expect((await request(app).get('/api/v1/admin/resorts').set(auth(token))).status).toBe(200);
      expect((await request(app).get('/api/v1/admin/insights/snow').set(auth(token))).status).toBe(200);
      expect((await request(app).get('/api/v1/admin/connections').set(auth(token))).status).toBe(200);
      expect((await request(app).get('/api/v1/admin/users').set(auth(token))).status).toBe(403);
      expect((await request(app).post('/api/v1/admin/users').set(auth(token)).send({
        email: 'nope@alpental.com', password: 'test-pass-2026', access_level: 'viewer', assigned_resort_id: 'alpental',
      })).status).toBe(403);
    }

    // Viewer can only look.
    expect((await request(app).post('/api/v1/admin/lifts/armstrong-express/status').set(auth(viewerToken)).send({ status: 'closed' })).status).toBe(403);
    expect((await request(app).put('/api/v1/admin/lifts/armstrong-express').set(auth(viewerToken)).send({ next_lift_mode: 'custom' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/snow/refresh').set(auth(viewerToken)).send({ resort_id: 'alpental' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/connections').set(auth(viewerToken)).send({
      from_lift_id: 'armstrong-express', to_lift_id: 'triple-60', status: 'open',
    })).status).toBe(403);

    // Operator can change lift status only.
    expect((await request(app).post('/api/v1/admin/lifts/armstrong-express/status').set(auth(operatorToken)).send({ status: 'open' })).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/lifts/armstrong-express').set(auth(operatorToken)).send({ next_lift_mode: 'custom' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/resorts/alpental/lifts').set(auth(operatorToken)).send({ name: 'Nope', status: 'closed' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/connections').set(auth(operatorToken)).send({
      from_lift_id: 'armstrong-express', to_lift_id: 'triple-60', status: 'open',
    })).status).toBe(403);

    // Manager can edit assigned mountain data, lift settings, snow, and connections.
    expect((await request(app).post('/api/v1/admin/snow/refresh').set(auth(managerToken)).send({ resort_id: 'alpental' })).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/lifts/chair-2').set(auth(managerToken)).send({ next_lift_mode: 'custom' })).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/resorts/alpental').set(auth(managerToken)).send({ name: 'Alpental' })).status).toBe(200);
    expect((await request(app).post('/api/v1/admin/resorts').set(auth(managerToken)).send({ name: 'Nope' })).status).toBe(403);

    // Managers are still limited to their assigned mountain.
    expect((await request(app).put('/api/v1/admin/lifts/julies').set(auth(managerToken)).send({ next_lift_mode: 'custom' })).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/connections').set(auth(managerToken)).send({
      from_lift_id: 'julies', to_lift_id: 'triple-60', status: 'open',
    })).status).toBe(403);

    const created = await request(app).post('/api/v1/admin/connections').set(auth(managerToken)).send({
      from_lift_id: 'armstrong-express', to_lift_id: 'triple-60', status: 'open', label: 'Test crossover',
    });
    expect(created.status).toBe(201);
    const updated = await request(app).put(`/api/v1/admin/connections/${created.body.connection.id}`).set(auth(managerToken)).send({
      status: 'closed', label: 'Closed crossover',
    });
    expect(updated.status).toBe(200);
    expect(updated.body.connection).toMatchObject({ status: 'closed', label: 'Closed crossover' });
    expect((await request(app).delete(`/api/v1/admin/connections/${created.body.connection.id}`).set(auth(managerToken))).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/connections/wildside-triple-60').set(auth(managerToken)).send({ status: 'closed' })).status).toBe(403);

    // Access changes take effect on the next request with the same token.
    const viewer = (await request(app).get('/api/v1/admin/users').set(auth(superToken))).body.users.find((user) => user.email === 'viewer@alpental.com');
    const promoted = await request(app).patch(`/api/v1/admin/users/${viewer.id}`).set(auth(superToken)).send({ access_level: 'operator' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.user.access_label).toBe('Lift operator');
    expect((await request(app).post('/api/v1/admin/lifts/armstrong-express/status').set(auth(viewerToken)).send({ status: 'open' })).status).toBe(200);

    // Password reset works and removal blocks future sign-in.
    const reset = await request(app).patch(`/api/v1/admin/users/${viewer.id}`).set(auth(superToken)).send({ password: 'new-pass-2026' });
    expect(reset.status).toBe(200);
    const oldLogin = await request(app).post('/api/v1/auth/login').send({ email: 'viewer@alpental.com', password: 'test-pass-2026' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post('/api/v1/auth/login').send({ email: 'viewer@alpental.com', password: 'new-pass-2026' });
    expect(newLogin.status).toBe(200);
    expect((await request(app).delete(`/api/v1/admin/users/${viewer.id}`).set(auth(superToken))).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'viewer@alpental.com', password: 'new-pass-2026' })).status).toBe(401);
  });

  it('only suggests lifts reachable from the lift just ridden and lets admins change that', async () => {
    const before = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'wildside', goal: 'balanced', count: 1, preview: true,
    });
    expect(before.status).toBe(200);
    expect(before.body.from_lift).toMatchObject({ lift_id: 'wildside', resort_id: 'snoqualmie-west', next_lift_mode: 'auto' });
    const beforeAccessible = before.body.accessible_lifts.map((lift) => lift.lift_id);
    expect(beforeAccessible).toContain('triple-60');
    expect(beforeAccessible).toEqual(expect.arrayContaining(['julies', 'pacific-crest', 'dodge-ridge']));
    expect(beforeAccessible).not.toContain('armstrong-express');
    expect(beforeAccessible).not.toContain('international');
    expect(before.body.accessible_lifts.every((lift) => ['snoqualmie-west', 'snoqualmie-central'].includes(lift.resort_id))).toBe(true);

    // Closing the crossover removes Central lifts from Wildside's next-lift choices.
    const closed = await request(app).put('/api/v1/admin/connections/wildside-triple-60').set(auth(superToken)).send({ status: 'closed' });
    expect(closed.status).toBe(200);
    expect(closed.body.connection.status).toBe('closed');
    const afterClose = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'wildside', goal: 'balanced', count: 1, preview: true,
    });
    expect(afterClose.status).toBe(200);
    const closedAccessible = afterClose.body.accessible_lifts.map((lift) => lift.lift_id);
    expect(closedAccessible).not.toContain('triple-60');
    expect(closedAccessible).not.toContain('armstrong-express');
    expect(afterClose.body.accessible_lifts.every((lift) => lift.resort_id === 'snoqualmie-west')).toBe(true);

    // Reopen the crossover and switch Wildside to custom: only the open connection is reachable.
    expect((await request(app).put('/api/v1/admin/connections/wildside-triple-60').set(auth(superToken)).send({ status: 'open' })).status).toBe(200);
    expect((await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({ next_lift_mode: 'custom' })).status).toBe(200);
    const custom = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'wildside', goal: 'balanced', count: 1, preview: true,
    });
    expect(custom.status).toBe(200);
    expect(custom.body.accessible_lifts.map((lift) => lift.lift_id)).toEqual(['triple-60']);
    expect(custom.body.from_lift.next_lift_mode).toBe('custom');

    // With the crossover open, a rider on Triple 60 can reach West lifts but not Alpental.
    const fromCentral = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'triple-60', goal: 'balanced', count: 1, preview: true,
    });
    expect(fromCentral.status).toBe(200);
    const centralAccessible = fromCentral.body.accessible_lifts.map((lift) => lift.lift_id);
    expect(centralAccessible).not.toContain('armstrong-express');
    expect(centralAccessible).toEqual(expect.arrayContaining(['triple-60', 'central-express', 'silver-fir']));

    // Unknown starting lifts are rejected.
    expect((await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({ from_lift_id: 'missing-lift' })).status).toBe(404);
    expect((await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({ from_lift_id: 'wildside', goal: 'not-a-goal' })).status).toBe(400);

    // Restore defaults for later checks.
    await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({ next_lift_mode: 'auto' });
  });

  it('creates a connection from a custom next-lift mode and resolves it in routing', async () => {
    const managerToken = await loginAs(app, { email: 'manager@alpental.com', password: 'test-pass-2026' });
    const created = await request(app).post('/api/v1/admin/connections').set(auth(managerToken)).send({
      from_lift_id: 'armstrong-express', to_lift_id: 'triple-60', status: 'open', label: 'Test link',
    });
    expect(created.status).toBe(201);
    await request(app).put('/api/v1/admin/lifts/armstrong-express').set(auth(managerToken)).send({ next_lift_mode: 'custom' });
    const recommendation = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'armstrong-express', goal: 'balanced', count: 1, preview: true,
    });
    expect(recommendation.status).toBe(200);
    expect(recommendation.body.accessible_lifts.map((lift) => lift.lift_id)).toEqual(['triple-60']);
    expect(recommendation.body.primary.lift_name).toBe('Triple 60');
    await request(app).delete(`/api/v1/admin/connections/${created.body.connection.id}`).set(auth(managerToken));
    await request(app).put('/api/v1/admin/lifts/armstrong-express').set(auth(managerToken)).send({ next_lift_mode: 'auto' });
  });

  it('saves checked accessible lifts per lift, keeps cross-resort connections scoped, and routes via a bridge lift', async () => {
    async function setWait(liftId, minutes) {
      await run(
        db,
        "UPDATE lift_wait_states SET displayed_wait_minutes = ?, predicted_arrival_wait_minutes = ?, data_mode = 'live', confidence_score = 0.9, provenance_label = 'test', updated_at = ? WHERE lift_id = ?",
        minutes, minutes, new Date().toISOString(), liftId
      );
    }

    // The detail view exposes effective accessible lifts and only the cross-resort connections.
    const detailRes = await request(app).get('/api/v1/admin/resorts/snoqualmie-west').set(auth(superToken));
    expect(detailRes.status).toBe(200);
    const wildside = detailRes.body.lifts.find((lift) => lift.id === 'wildside');
    expect(wildside.next_lift_mode).toBe('auto');
    expect(wildside.accessible_lift_ids).toEqual(expect.arrayContaining(['julies', 'dodge-ridge', 'pacific-crest', 'little-thunder']));
    expect(wildside.accessible_lift_ids).not.toContain('wildside');
    expect(wildside.cross_resort_connections).toEqual([
      expect.objectContaining({ to_lift_id: 'triple-60', to_resort_id: 'snoqualmie-central' }),
    ]);
    expect(wildside.cross_resort_connections.map((connection) => connection.to_lift_id)).not.toContain('central-express');

    // Check only Julie's and Triple 60 for Wildside. It switches to explicit choices.
    const updated = await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({
      accessible_lift_ids: ['julies', 'triple-60'],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.next_lift_mode).toBe('custom');
    expect([...updated.body.accessible_lift_ids].sort()).toEqual(['julies', 'triple-60']);
    expect(updated.body.cross_resort_connections.map((connection) => connection.to_lift_id)).toEqual(['triple-60']);

    // Dodge Ridge has the shortest line across the resort but is not directly accessible.
    // A rider can take Julie's first (accessible from Wildside, and can reach Dodge Ridge).
    // Admin lift edits recalculate every wait state at the resort, so set the
    // test waits after the PUT request.
    await setWait('dodge-ridge', 1);
    await setWait('julies', 8);
    await setWait('triple-60', 12);
    await setWait('pacific-crest', 14);
    await setWait('central-express', 15);
    await setWait('silver-fir', 14);
    const routed = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'wildside', goal: 'shortest_lines', count: 1, preview: true,
    });
    expect(routed.status).toBe(200);
    expect(routed.body.accessible_lifts.map((lift) => lift.lift_id).sort()).toEqual(['julies', 'triple-60']);
    expect(routed.body.primary).toMatchObject({
      lift_id: 'dodge-ridge',
      lift_name: 'Dodge Ridge',
      via_lift_id: 'julies',
      via_lift_name: "Julie's",
      final_goal: true,
    });
    expect(routed.body.primary.route.map((item) => item.lift_id)).toEqual(['julies', 'dodge-ridge']);
    expect(routed.body.message).toContain('Take Julie\'s first');
    expect(routed.body.message).toContain('Your final goal is Dodge Ridge');

    // When Dodge Ridge is checked directly, it is the goal without a bridge stop.
    const directUpdated = await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({
      accessible_lift_ids: ['julies', 'dodge-ridge', 'triple-60'],
    });
    expect(directUpdated.status).toBe(200);
    await setWait('dodge-ridge', 1);
    await setWait('julies', 8);
    await setWait('triple-60', 12);
    await setWait('pacific-crest', 14);
    await setWait('central-express', 15);
    await setWait('silver-fir', 14);
    const directRouted = await request(app).post('/api/v1/routing/recommend').set(appAccess(appToken)).send({
      from_lift_id: 'wildside', goal: 'shortest_lines', count: 1, preview: true,
    });
    expect(directRouted.status).toBe(200);
    expect(directRouted.body.primary).toMatchObject({ lift_id: 'dodge-ridge', via_lift_id: null, via_lift_name: null, final_goal: false });

    // Creating a lift accepts checked accessible lifts and stores them as open connections.
    const created = await request(app).post('/api/v1/admin/resorts/alpental/lifts/quick-add').set(auth(superToken)).send({
      name: 'Access Test Express', status: 'closed', accessible_lift_ids: ['armstrong-express'],
    });
    expect(created.status).toBe(201);
    expect(created.body.next_lift_mode).toBe('custom');
    expect(created.body.accessible_lift_ids).toEqual(['armstrong-express']);
    const afterCreate = await request(app).get('/api/v1/admin/resorts/alpental').set(auth(superToken));
    const added = afterCreate.body.lifts.find((lift) => lift.id === created.body.id);
    expect(added.accessible_lift_ids).toEqual(['armstrong-express']);

    // Bad destinations and self-connections are rejected.
    expect((await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({
      accessible_lift_ids: ['missing-lift'],
    })).status).toBe(400);
    expect((await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({
      accessible_lift_ids: ['wildside'],
    })).status).toBe(400);

    await request(app).put('/api/v1/admin/lifts/wildside').set(auth(superToken)).send({ next_lift_mode: 'auto' });
  });
});
