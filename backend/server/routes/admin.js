// Staff-only API routes for resorts, lifts, status, snow, analytics, contact, connections, users, API keys, and internal docs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { all, get, run, transaction } from '../lib/db.js';
import { recalculateResortWaitStates } from '../lib/forecast.js';
import { getLatestSnow, serializeSnow } from '../lib/board.js';
import { buildSnowDemandInsights, loadResortSnowSamples, refreshResortSnow, triggerSnowRefresh } from '../lib/snow.js';
import { buildAdminAnalytics, getLiftActivity, getLiftWaitHistory } from '../lib/analytics.js';
import { autoCreateLift, autoCreateResort } from '../lib/resortSetup.js';
import {
  ACCESS_LEVELS,
  ACCESS_LEVEL_DESCRIPTIONS,
  ACCESS_LEVEL_LABELS,
  NEXT_LIFT_MODES,
  buildTelemetryHealth,
  createAdminUser,
  createLiftRecord,
  createResortRecord,
  deleteAdminUser,
  getAdminResortDetail,
  httpError,
  importResortBundle,
  listAdminUsers,
  rotateRfidKey,
  safeUser,
  saveLiftCurves,
  updateAdminUser,
  updateLiftRecord,
  updateResortRecord,
} from '../lib/admin.js';
import { createConnection, deleteConnection, getConnection, listConnections, updateConnection } from '../lib/connections.js';
import { assertResortAccess, requireAuth, requireCapability, requireRoles } from '../middleware.js';
import { normalizeStatus, nowIso } from '../lib/util.js';
import { serializeContactMessage } from '../lib/contact.js';
import { API_KEY_SCOPES, API_PLANS, createApiClient, listApiClients, revokeApiClient } from '../lib/apiKeys.js';
import { createManualRun, deleteRunRecord, syncResortRuns, updateRunRecord } from '../lib/runs.js';

const PRIVATE_DOCS_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../private/docs.json');

function toBool(value) {
  return value === true || value === 1 || value === 'true' || value === '1';
}

export function createAdminRouter(db) {
  const router = express.Router();
  router.use(requireAuth, requireRoles('super_admin', 'resort_operator'));

  const getResortRow = async (resortId) => {
    const resort = await get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
    if (!resort) throw httpError(404, 'Resort not found.');
    return resort;
  };

  const requireSuperAdmin = (req, res, next) => {
    if (req.user?.role !== 'super_admin') return res.status(403).json({ error: 'Only a super admin can perform this action.' });
    next();
  };

  const accessibleResorts = async (user) => {
    const rows = await all(db, 'SELECT * FROM resorts ORDER BY name ASC');
    if (user.role === 'resort_operator') return rows.filter((row) => row.id === user.assigned_resort_id);
    return rows;
  };

  router.get('/resorts', async (req, res) => {
    const rows = await accessibleResorts(req.user);
    const resorts = [];
    for (const row of rows) {
      const lifts = await all(db, 'SELECT id, status FROM lifts WHERE resort_id = ?', row.id);
      resorts.push({
        id: row.id,
        name: row.name,
        region: row.region,
        timezone: row.timezone,
        pass_tier: row.pass_tier,
        is_active: Boolean(row.is_active),
        has_rfid_key: Boolean(row.rfid_api_key_hash),
        status_feed_type: row.status_feed_type,
        status_feed_url: row.status_feed_url,
        runs_feed_type: row.runs_feed_type || 'manual',
        runs_feed_url: row.runs_feed_url || null,
        runs_feed_area: row.runs_feed_area || null,
        runs_synced_at: row.runs_synced_at || null,
        lift_count: lifts.length,
        open_lift_count: lifts.filter((lift) => lift.status === 'open').length,
        snow: serializeSnow(await getLatestSnow(db, row.id)),
        updated_at: row.updated_at,
      });
    }
    res.json({ resorts, role: req.user.role, user: req.user });
  });

  // App use, prediction accuracy by lift, live app riders, and flagged outliers.
  router.get('/analytics', async (req, res, next) => {
    try {
      const rows = await accessibleResorts(req.user);
      if (rows.length === 0) throw httpError(404, 'No resorts are available for this account.');
      const requested = req.query.resort_id ? String(req.query.resort_id) : null;
      if (requested) {
        if (req.user.role === 'resort_operator' && requested !== req.user.assigned_resort_id) {
          throw httpError(403, 'You do not have access to that resort.');
        }
        if (!rows.some((row) => row.id === requested)) throw httpError(404, 'Resort not found.');
      }
      const selected = rows.find((row) => row.id === requested) || rows[0];
      const lifts = await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', selected.id);
      const analytics = await buildAdminAnalytics(db, { resort: selected, lifts, now: new Date() });
      res.json({
        generated_at: analytics.generated_at,
        resorts: rows.map((row) => ({ id: row.id, name: row.name })),
        ...analytics,
      });
    } catch (error) {
      next(error);
    }
  });

  // One lift: app users on it right now, their waits, accuracy, recent waits.
  router.get('/lifts/:id/activity', async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      const resort = await getResortRow(lift.resort_id);
      res.json(await getLiftActivity(db, { lift, resort, now: new Date() }));
    } catch (error) {
      next(error);
    }
  });

  // Historical wait graph for one lift with a local date range and time range.
  router.get('/lifts/:id/wait-history', async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      const resort = await getResortRow(lift.resort_id);
      res.json(await getLiftWaitHistory(db, {
        lift,
        resort,
        from: req.query.from,
        to: req.query.to,
        startTime: req.query.start_time,
        endTime: req.query.end_time,
        now: new Date(),
      }));
    } catch (error) {
      next(error);
    }
  });

  // Snow insight graph: expected visitors per weekday under each snow condition.
  router.get('/insights/snow', async (req, res, next) => {
    try {
      const rows = await accessibleResorts(req.user);
      if (rows.length === 0) throw httpError(404, 'No resorts are available for this account.');
      const requested = req.query.resort_id ? String(req.query.resort_id) : null;
      if (requested) {
        if (req.user.role === 'resort_operator' && requested !== req.user.assigned_resort_id) {
          throw httpError(403, 'You do not have access to that resort.');
        }
        if (!rows.some((row) => row.id === requested)) throw httpError(404, 'Resort not found.');
      }
      const selected = rows.find((row) => row.id === requested) || rows[0];
      triggerSnowRefresh(db, { fetchImpl: req.app.locals.snowFetch || null }).catch(() => {});
      const now = new Date();
      const latest = await getLatestSnow(db, selected.id);
      const samples = await loadResortSnowSamples(db, selected, { now });
      const insight = buildSnowDemandInsights({ resort: selected, snow: latest, samples, now });
      res.json({
        generated_at: insight.generated_at,
        resorts: rows.map((row) => ({ id: row.id, name: row.name })),
        insight,
      });
    } catch (error) {
      next(error);
    }
  });

  // Pull the latest snow conditions from the weather API for the selected resort.
  router.post('/snow/refresh', requireCapability('refresh_snow'), async (req, res, next) => {
    try {
      let resortId = req.body?.resort_id ? String(req.body.resort_id) : (req.query.resort_id ? String(req.query.resort_id) : null);
      if (!resortId) {
        if (req.user.role === 'resort_operator') {
          resortId = req.user.assigned_resort_id;
        } else {
          const first = await get(db, 'SELECT id FROM resorts ORDER BY name ASC LIMIT 1');
          resortId = first?.id || null;
        }
      }
      if (!resortId) throw httpError(404, 'Resort not found.');
      const resortRow = await getResortRow(resortId);
      assertResortAccess(req.user, resortId);
      const now = new Date();
      const result = await refreshResortSnow(db, resortRow, { fetchImpl: req.app.locals.snowFetch || null, force: true, now });
      const samples = await loadResortSnowSamples(db, resortRow, { now });
      const insight = buildSnowDemandInsights({ resort: resortRow, snow: await getLatestSnow(db, resortId), samples, now });
      res.json({ ok: Boolean(result.updated), error: result.error || null, resort_id: resortId, snow: result.snow || insight.snow, insight });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts', requireSuperAdmin, async (req, res, next) => {
    try {
      const row = await createResortRecord(db, req.body || {});
      const detail = await getAdminResortDetail(db, row.id);
      res.status(201).json(detail);
    } catch (error) {
      next(error);
    }
  });

  // Add a mountain from a name and place. The server finds the location, draws
  // the mountain area, adds a first lift with curves, and pulls live snow.
  router.post('/resorts/quick-add', requireSuperAdmin, async (req, res, next) => {
    try {
      const detail = await autoCreateResort(db, req.body || {}, {
        fetchImpl: req.app.locals.geocodeFetch || null,
        snowFetch: req.app.locals.snowFetch || null,
        now: new Date(),
      });
      res.status(201).json(detail);
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/bulk-import', requireSuperAdmin, async (req, res, next) => {
    try {
      const bundle = req.body?.bundle ?? req.body;
      const detail = await importResortBundle(db, bundle);
      res.status(201).json(detail);
    } catch (error) {
      next(error);
    }
  });

  router.get('/resorts/:id', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      res.json(await getAdminResortDetail(db, req.params.id));
    } catch (error) {
      next(error);
    }
  });

  router.put('/resorts/:id', requireCapability('edit_resort'), async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      await updateResortRecord(db, req.params.id, req.body || {});
      res.json(await getAdminResortDetail(db, req.params.id));
    } catch (error) {
      next(error);
    }
  });

  // Pull the latest runs and lifts from the resort's trail report page.
  router.post('/resorts/:id/runs/sync', requireCapability('refresh_snow'), async (req, res, next) => {
    try {
      const resort = await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      if ((resort.runs_feed_type || 'manual') === 'manual' || !resort.runs_feed_url) {
        throw httpError(400, 'No runs source is configured for this resort.');
      }
      const result = await syncResortRuns(db, resort, {
        fetchImpl: req.app.locals.runsFetch || null,
        allowLocalhost: process.env.NODE_ENV !== 'production',
        now: new Date(),
      });
      if (!result.ok) {
        return res.status(502).json({ ok: false, error: result.error || 'Could not sync runs from the resort website.' });
      }
      const detail = await getAdminResortDetail(db, req.params.id);
      res.json({ ok: true, resort_id: resort.id, runs: detail.runs, report_lifts: detail.report_lifts, created_lifts: result.created_lifts || 0 });
    } catch (error) {
      next(error);
    }
  });

  // Staff can add and edit runs by hand. Manual runs stay in place when the
  // resort website sync runs.
  router.post('/resorts/:id/runs', requireCapability('edit_resort'), async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const item = await createManualRun(db, req.params.id, req.body || {}, { now: new Date() });
      res.status(201).json({ run: item });
    } catch (error) {
      next(error);
    }
  });

  router.put('/runs/:id', requireCapability('edit_resort'), async (req, res, next) => {
    try {
      const existing = await get(db, 'SELECT id, resort_id FROM resort_runs WHERE id = ?', req.params.id);
      if (!existing) throw httpError(404, 'Run not found.');
      assertResortAccess(req.user, existing.resort_id);
      const item = await updateRunRecord(db, req.params.id, req.body || {}, { now: new Date() });
      res.json({ run: item });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/runs/:id', requireCapability('edit_resort'), async (req, res, next) => {
    try {
      const existing = await get(db, 'SELECT id, resort_id FROM resort_runs WHERE id = ?', req.params.id);
      if (!existing) throw httpError(404, 'Run not found.');
      assertResortAccess(req.user, existing.resort_id);
      res.json(await deleteRunRecord(db, req.params.id));
    } catch (error) {
      next(error);
    }
  });

  router.delete('/resorts/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      await run(db, 'DELETE FROM resorts WHERE id = ?', req.params.id);
      res.json({ ok: true, id: req.params.id });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/lifts', requireCapability('edit_lifts'), async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const lift = await createLiftRecord(db, req.params.id, req.body || {});
      const detail = await getAdminResortDetail(db, req.params.id);
      res.status(201).json(detail.lifts.find((item) => item.id === lift.id));
    } catch (error) {
      next(error);
    }
  });

  // Add a lift from a name. Map zones, type, capacity, ride time, and starter
  // wait curves are filled in automatically.
  router.post('/resorts/:id/lifts/quick-add', requireCapability('edit_lifts'), async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const lift = await autoCreateLift(db, req.params.id, req.body || {}, { now: new Date() });
      res.status(201).json(lift);
    } catch (error) {
      next(error);
    }
  });

  router.put('/lifts/:id', requireCapability('edit_lifts'), async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      await updateLiftRecord(db, req.params.id, req.body || {});
      const detail = await getAdminResortDetail(db, lift.resort_id);
      res.json(detail.lifts.find((item) => item.id === lift.id));
    } catch (error) {
      next(error);
    }
  });

  router.delete('/lifts/:id', requireCapability('edit_lifts'), async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      const siblings = await all(db, 'SELECT id, adjacent_overflow_lift_ids FROM lifts WHERE resort_id = ? AND id != ?', lift.resort_id, lift.id);
      await transaction(db, async (txDb) => {
        await run(txDb, 'DELETE FROM lifts WHERE id = ?', lift.id);
        for (const sibling of siblings) {
          const parsed = JSON.parse(sibling.adjacent_overflow_lift_ids || '[]');
          const filtered = parsed.filter((id) => id !== lift.id);
          await run(txDb, 'UPDATE lifts SET adjacent_overflow_lift_ids = ? WHERE id = ?', JSON.stringify(filtered), sibling.id);
        }
      });
      await recalculateResortWaitStates(db, lift.resort_id);
      res.json({ ok: true, id: lift.id });
    } catch (error) {
      next(error);
    }
  });

  router.put('/lifts/:id/curves', requireCapability('edit_lifts'), async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      const generateDefault = toBool(req.body?.generate_default);
      const curves = await saveLiftCurves(db, lift.id, req.body?.curves, { generateDefault });
      res.json({ lift_id: lift.id, curves });
    } catch (error) {
      next(error);
    }
  });

  router.post('/lifts/:id/status', requireCapability('set_lift_status'), async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      const status = normalizeStatus(req.body?.status);
      if (!status) throw httpError(400, 'status must be open, closed, hold, or wind_hold.');
      const patch = { status };
      if (req.body?.active_runs_count !== undefined) patch.active_runs_count = req.body.active_runs_count;
      await updateLiftRecord(db, lift.id, patch);
      const detail = await getAdminResortDetail(db, lift.resort_id);
      res.json({ lift: detail.lifts.find((item) => item.id === lift.id), detail });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/rfid-key/rotate', requireCapability('edit_resort'), async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const key = await rotateRfidKey(db, req.params.id);
      res.json({
        ok: true,
        resort_id: req.params.id,
        rfid_api_key: key,
        notice: 'Copy this key now. It is stored only as a hash and cannot be shown again.',
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/telemetry/health', async (req, res, next) => {
    try {
      let resortId = req.query.resort_id ? String(req.query.resort_id) : null;
      if (resortId) {
        await getResortRow(resortId);
        assertResortAccess(req.user, resortId);
      } else if (req.user.role === 'resort_operator') {
        resortId = req.user.assigned_resort_id;
      }
      res.json(await buildTelemetryHealth(db, { resortId }));
    } catch (error) {
      next(error);
    }
  });

  // Contact form messages are visible to the super admin only.
  router.get('/contact-messages', requireSuperAdmin, async (req, res, next) => {
    try {
      const rows = await all(db, 'SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 200');
      const unread = await get(db, 'SELECT COUNT(*) AS count FROM contact_messages WHERE is_read = 0');
      const total = await get(db, 'SELECT COUNT(*) AS count FROM contact_messages');
      const service = req.app.locals.contactService;
      res.json({
        messages: rows.map(serializeContactMessage),
        unread_count: Number(unread?.count) || 0,
        total: Number(total?.count) || 0,
        forwarding: {
          configured: Boolean(service?.isEmailConfigured?.()),
          to: service?.emailTo || null,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/contact-messages/:id/read', requireSuperAdmin, async (req, res, next) => {
    try {
      const existing = await get(db, 'SELECT * FROM contact_messages WHERE id = ?', req.params.id);
      if (!existing) throw httpError(404, 'Contact message not found.');
      const read = req.body?.read === undefined ? true : toBool(req.body.read);
      await run(
        db,
        'UPDATE contact_messages SET is_read = ?, read_at = ? WHERE id = ?',
        read ? 1 : 0,
        read ? nowIso() : null,
        existing.id
      );
      const updated = await get(db, 'SELECT * FROM contact_messages WHERE id = ?', existing.id);
      const unread = await get(db, 'SELECT COUNT(*) AS count FROM contact_messages WHERE is_read = 0');
      res.json({ message: serializeContactMessage(updated), unread_count: Number(unread?.count) || 0 });
    } catch (error) {
      next(error);
    }
  });

  // ---- Internal docs and API clients (super admin only) ----
  router.get('/docs', requireSuperAdmin, (req, res, next) => {
    try {
      if (!fs.existsSync(PRIVATE_DOCS_FILE)) {
        return res.status(503).json({ error: 'Internal docs are not built yet. Run npm run build:content.' });
      }
      res.set('Cache-Control', 'no-store');
      return res.json(JSON.parse(fs.readFileSync(PRIVATE_DOCS_FILE, 'utf8')));
    } catch (error) {
      return next(error);
    }
  });

  router.get('/api-keys', requireSuperAdmin, async (req, res, next) => {
    try {
      res.json({
        clients: await listApiClients(db),
        scopes: API_KEY_SCOPES,
        plans: API_PLANS,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/api-keys', requireSuperAdmin, async (req, res, next) => {
    try {
      const { client, api_key } = await createApiClient(db, req.body || {});
      res.status(201).json({
        client,
        api_key,
        notice: 'Copy this API key now. It is stored only as a hash and cannot be shown again.',
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/api-keys/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      res.json({ ok: true, client: await revokeApiClient(db, req.params.id) });
    } catch (error) {
      next(error);
    }
  });

  // ---- Admin accounts (super admin only) ----
  router.get('/users', requireSuperAdmin, async (req, res, next) => {
    try {
      const users = await listAdminUsers(db);
      const resorts = await all(db, 'SELECT id, name FROM resorts ORDER BY name ASC');
      res.json({
        users,
        resorts,
        access_levels: ACCESS_LEVELS.map((value) => ({
          value,
          label: ACCESS_LEVEL_LABELS[value],
          description: ACCESS_LEVEL_DESCRIPTIONS[value],
          needs_resort: value !== 'super_admin',
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/users', requireSuperAdmin, async (req, res, next) => {
    try {
      const user = await createAdminUser(db, {
        email: req.body?.email,
        password: req.body?.password,
        role: req.body?.role,
        accessLevel: req.body?.access_level,
        assignedResortId: req.body?.assigned_resort_id || null,
      });
      res.status(201).json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/users/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      const user = await updateAdminUser(db, req.params.id, {
        access_level: req.body?.access_level,
        assigned_resort_id: req.body?.assigned_resort_id,
        password: req.body?.password,
      }, { actingUserId: req.user.id });
      res.json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/users/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      res.json(await deleteAdminUser(db, req.params.id, { actingUserId: req.user.id }));
    } catch (error) {
      next(error);
    }
  });

  // ---- Next-lift connections (editable routing graph) ----
  router.get('/connections', async (req, res, next) => {
    try {
      const requestedResortId = req.query.resort_id ? String(req.query.resort_id) : null;
      let fromResortId = null;
      if (req.user.role !== 'super_admin') {
        fromResortId = req.user.assigned_resort_id;
      } else if (requestedResortId) {
        fromResortId = requestedResortId;
      }
      const connections = await listConnections(db, { fromResortId });
      const lifts = await all(db, `
        SELECT l.id, l.name, l.resort_id, l.status, l.next_lift_mode, r.name AS resort_name
          FROM lifts l JOIN resorts r ON r.id = l.resort_id
         ORDER BY r.name ASC, l.name ASC
      `);
      const resorts = await all(db, 'SELECT id, name FROM resorts ORDER BY name ASC');
      res.json({
        connections,
        lifts,
        resorts,
        modes: NEXT_LIFT_MODES,
        can_manage: Boolean(req.user.capabilities?.manage_connections),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/connections', requireCapability('manage_connections'), async (req, res, next) => {
    try {
      const fromLift = await get(db, 'SELECT id, resort_id FROM lifts WHERE id = ?', String(req.body?.from_lift_id || ''));
      if (!fromLift) throw httpError(400, 'from_lift_id does not exist.');
      assertResortAccess(req.user, fromLift.resort_id);
      const connection = await createConnection(db, req.body || {});
      res.status(201).json({ connection });
    } catch (error) {
      next(error);
    }
  });

  router.put('/connections/:id', requireCapability('manage_connections'), async (req, res, next) => {
    try {
      const existing = await getConnection(db, req.params.id);
      if (!existing) throw httpError(404, 'Connection not found.');
      assertResortAccess(req.user, existing.from_resort_id);
      if (req.body?.from_lift_id !== undefined) {
        const nextFrom = await get(db, 'SELECT id, resort_id FROM lifts WHERE id = ?', String(req.body.from_lift_id || ''));
        if (!nextFrom) throw httpError(400, 'from_lift_id does not exist.');
        assertResortAccess(req.user, nextFrom.resort_id);
      }
      const connection = await updateConnection(db, req.params.id, req.body || {});
      res.json({ connection });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/connections/:id', requireCapability('manage_connections'), async (req, res, next) => {
    try {
      const existing = await getConnection(db, req.params.id);
      if (!existing) throw httpError(404, 'Connection not found.');
      assertResortAccess(req.user, existing.from_resort_id);
      res.json(await deleteConnection(db, req.params.id));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
