// Staff-only API routes for resorts, lifts, status, snow, analytics, contact, connections, users, API keys, and internal docs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { all, get, parseJsonColumn, run, transaction } from '../lib/db.js';
import { recalculateResortWaitStates } from '../lib/forecast.js';
import { getLatestSnow, serializeSnow } from '../lib/board.js';
import { buildSnowDemandInsights, loadResortSnowSamples, refreshResortSnow, triggerSnowRefresh } from '../lib/snow.js';
import { buildAdminAnalytics, getLiftActivity } from '../lib/analytics.js';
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
import {
  MAX_UPLOAD_BYTES,
  REEL_EXTENSIONS,
  createImagePost,
  createReelPost,
  deleteSocialPost,
  getPostWithReel,
  getReelRow,
  getSocialPostRow,
  listSocialPosts,
  publishSocialPostNow,
  retrySocialPost,
  serializePost,
  serializeReel,
  updateSocialPost,
} from '../lib/socialPosts.js';
import { loadSocialDefaults } from '../lib/socialDefaults.js';
import { resolveUploadDir, sourcePathFor } from '../lib/reelWorker.js';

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

  // ---- Social schedule and reel studio (super admin only) ----
  const mediaBaseFor = (req) => `${req.protocol}://${req.get('host')}/api/v1/social/media`;

  router.get('/social/posts', requireSuperAdmin, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await listSocialPosts(db, req));
    } catch (error) {
      next(error);
    }
  });

  router.post('/social/posts', requireSuperAdmin, async (req, res, next) => {
    try {
      const post = await createImagePost(db, req.body || {}, { actorId: req.user.id });
      res.status(201).json({ post });
    } catch (error) {
      next(error);
    }
  });

  router.put('/social/posts/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      const { row, reel } = await updateSocialPost(db, req.params.id, req.body || {});
      res.json({
        post: serializePost(row, { reel, defaults: loadSocialDefaults(), mediaBase: mediaBaseFor(req) }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/social/posts/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      const { row, reel } = await getPostWithReel(db, req.params.id);
      const result = await deleteSocialPost(db, row.id);
      if (reel) {
        const uploadDir = resolveUploadDir(req.app);
        for (const ext of REEL_EXTENSIONS) {
          fs.rmSync(path.join(uploadDir, `${reel.id}.${ext}`), { force: true });
        }
      }
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/social/posts/:id/publish-now', requireSuperAdmin, async (req, res, next) => {
    try {
      await publishSocialPostNow(db, req.params.id);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post('/social/posts/:id/retry', requireSuperAdmin, async (req, res, next) => {
    try {
      await retrySocialPost(db, req.params.id);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post('/social/reels', requireSuperAdmin, async (req, res, next) => {
    try {
      const { post, reel } = await createReelPost(db, req.body || {}, { actorId: req.user.id });
      res.status(201).json({
        post: serializePost(post, { reel, defaults: loadSocialDefaults(), mediaBase: mediaBaseFor(req) }),
        reel: serializeReel(reel, { mediaBase: mediaBaseFor(req) }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/social/reels/:id', requireSuperAdmin, async (req, res, next) => {
    try {
      const reel = await getReelRow(db, req.params.id);
      const post = await getSocialPostRow(db, reel.post_id);
      res.set('Cache-Control', 'no-store');
      res.json({
        reel: serializeReel(reel, { mediaBase: mediaBaseFor(req) }),
        post: serializePost(post, { reel, defaults: loadSocialDefaults(), mediaBase: mediaBaseFor(req) }),
      });
    } catch (error) {
      next(error);
    }
  });

  // Stream the raw video to a temp file, then let the background worker edit it.
  router.put('/social/reels/:id/video', requireSuperAdmin, async (req, res) => {
    let reel;
    try {
      reel = await getReelRow(db, req.params.id);
      const post = await get(db, 'SELECT * FROM social_posts WHERE id = ?', reel.post_id);
      if (!post) return res.status(404).json({ error: 'Social post not found.' });
      const results = parseJsonColumn(post.results, {});
      if (post.status === 'published' || Object.values(results).some((item) => item?.status === 'published')) {
        return res.status(400).json({ error: 'This post already has a published platform. Create a new reel instead.' });
      }

      let fileName = String(req.headers['x-file-name'] || 'clip.mp4');
      try { fileName = decodeURIComponent(fileName); } catch { /* keep the raw name */ }
      fileName = fileName.split(/[\\/]/).pop().slice(0, 160) || 'clip.mp4';
      const nameExt = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      let ext = null;
      if (contentType === 'video/mp4') ext = nameExt === 'm4v' ? 'm4v' : 'mp4';
      else if (contentType === 'video/quicktime') ext = 'mov';
      else if (contentType === 'video/webm') ext = 'webm';
      else if (contentType === 'video/x-matroska') ext = 'mkv';
      else if (contentType === 'video/x-m4v') ext = 'm4v';
      else if (contentType === 'application/octet-stream' && REEL_EXTENSIONS.includes(nameExt)) ext = nameExt;
      if (!ext) return res.status(415).json({ error: 'Upload an MP4, MOV, M4V, WebM, or MKV video.' });

      const declared = Number(req.headers['content-length'] || 0);
      if (!Number.isFinite(declared) || declared <= 0) return res.status(411).json({ error: 'The upload size is missing.' });
      if (declared > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ error: `Videos can be up to ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.` });
      }

      const uploadDir = resolveUploadDir(req.app);
      fs.mkdirSync(uploadDir, { recursive: true });
      for (const other of REEL_EXTENSIONS) {
        const otherPath = path.join(uploadDir, `${reel.id}.${other}`);
        if (other !== ext) fs.rmSync(otherPath, { force: true });
      }
      const targetPath = sourcePathFor({ ...reel, source_ext: ext }, uploadDir);
      const tempPath = `${targetPath}.uploading`;
      fs.rmSync(tempPath, { force: true });
      const output = fs.createWriteStream(tempPath);
      let received = 0;
      let aborted = false;

      const abortUpload = (status, message) => {
        if (aborted) return;
        aborted = true;
        req.unpipe(output);
        output.destroy();
        fs.rmSync(tempPath, { force: true });
        req.resume();
        if (!res.headersSent) res.status(status).json({ error: message });
      };

      req.on('aborted', () => {
        aborted = true;
        output.destroy();
        fs.rmSync(tempPath, { force: true });
      });
      output.on('error', (error) => {
        console.error('[vrtiq] reel upload write failed:', error.message);
        abortUpload(500, 'Could not save the upload.');
      });
      output.on('finish', async () => {
        if (aborted) return;
        received = output.bytesWritten;
        try {
          if (received > MAX_UPLOAD_BYTES) {
            fs.rmSync(tempPath, { force: true });
            if (!res.headersSent) res.status(413).json({ error: 'The video is too large.' });
            return;
          }
          if (received < 1024) {
            fs.rmSync(tempPath, { force: true });
            if (!res.headersSent) res.status(400).json({ error: 'That file looks empty. Upload a video file.' });
            return;
          }
          fs.renameSync(tempPath, targetPath);
          const timestamp = nowIso();
          await run(
            db,
            `UPDATE social_reels
                SET status = 'uploaded', progress = ?, error = NULL, source_filename = ?, source_ext = ?, source_bytes = ?, updated_at = ?
              WHERE id = ?`,
            'Uploaded. Waiting for the editor.', fileName, ext, received, timestamp, reel.id
          );
          await run(
            db,
            `UPDATE social_posts
                SET status = 'processing', last_error = NULL, attempts = 0, results = '{}', updated_at = ?
              WHERE id = ?`,
            timestamp, post.id
          );
          const updated = await getReelRow(db, reel.id);
          res.status(202).json({ reel: serializeReel(updated, { mediaBase: mediaBaseFor(req) }) });
        } catch (error) {
          console.error('[vrtiq] reel upload save failed:', error.message);
          fs.rmSync(tempPath, { force: true });
          if (!res.headersSent) res.status(500).json({ error: 'Could not save the upload.' });
        }
      });
      req.pipe(output);
    } catch (error) {
      if (!res.headersSent) res.status(Number(error.statusCode) || 500).json({ error: error.message || 'Could not start the upload.' });
    }
  });

  // Re-run the editor for a failed reel when the original upload is still saved.
  router.post('/social/reels/:id/retry', requireSuperAdmin, async (req, res, next) => {
    try {
      const reel = await getReelRow(db, req.params.id);
      if (reel.status !== 'failed') throw httpError(400, 'Only a failed reel can be retried.');
      const uploadDir = resolveUploadDir(req.app);
      if (!fs.existsSync(sourcePathFor(reel, uploadDir))) {
        throw httpError(400, 'The original upload is no longer on the server. Upload the video again.');
      }
      const timestamp = nowIso();
      await run(
        db,
        "UPDATE social_reels SET status = 'uploaded', progress = 'Queued to try again', error = NULL, updated_at = ? WHERE id = ?",
        timestamp, reel.id
      );
      await run(
        db,
        "UPDATE social_posts SET status = 'processing', last_error = NULL, updated_at = ? WHERE id = ?",
        timestamp, reel.post_id
      );
      res.json({ ok: true, reel: serializeReel(await getReelRow(db, reel.id), { mediaBase: mediaBaseFor(req) }) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
