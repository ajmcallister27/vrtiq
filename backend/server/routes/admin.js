import express from 'express';
import { all, get, run, transaction } from '../lib/db.js';
import { hydrateLiftRow, recalculateResortWaitStates } from '../lib/forecast.js';
import { getLatestSnow, hydrateResortRow, serializeSnow } from '../lib/board.js';
import { fetchAndParseStatusFeed } from '../lib/feed.js';
import {
  applySnowUpdate,
  buildTelemetryHealth,
  createAdminUser,
  createLiftRecord,
  createResortRecord,
  createSeedTokenRecord,
  createSponsorRecord,
  getAdminResortDetail,
  httpError,
  importResortBundle,
  rotateRfidKey,
  safeUser,
  saveLiftCurves,
  updateLiftRecord,
  updateResortRecord,
  updateSponsorRecord,
} from '../lib/admin.js';
import { assertResortAccess, requireAuth, requireRoles } from '../middleware.js';
import { normalizeStatus, nowIso } from '../lib/util.js';

function toBool(value) {
  return value === true || value === 1 || value === 'true' || value === '1';
}

function decorateSponsor(sponsor) {
  const impressions = Number(sponsor.impressions || 0);
  const clicks = Number(sponsor.clicks || 0);
  return {
    ...sponsor,
    is_active: Boolean(sponsor.is_active),
    ctr_pct: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(1)) : 0,
  };
}

function decorateToken(token, liftCounts) {
  return {
    ...token,
    is_active: Boolean(token.is_active),
    activation_count: Number(token.activation_count || 0),
    observations_count: Number(token.observations_count || 0),
    seed_observations_by_lift: liftCounts || {},
  };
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

  router.get('/resorts', async (req, res) => {
    let rows = await all(db, 'SELECT * FROM resorts ORDER BY name ASC');
    if (req.user.role === 'resort_operator') {
      rows = rows.filter((row) => row.id === req.user.assigned_resort_id);
    }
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

  router.post('/resorts', requireSuperAdmin, async (req, res, next) => {
    try {
      const row = await createResortRecord(db, req.body || {});
      const detail = await getAdminResortDetail(db, row.id);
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

  router.put('/resorts/:id', async (req, res, next) => {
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

  router.post('/resorts/:id/lifts', async (req, res, next) => {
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

  router.put('/lifts/:id', async (req, res, next) => {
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

  router.delete('/lifts/:id', async (req, res, next) => {
    try {
      const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', req.params.id);
      if (!lift) throw httpError(404, 'Lift not found.');
      assertResortAccess(req.user, lift.resort_id);
      // Remove references to the deleted lift from siblings.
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

  router.put('/lifts/:id/curves', async (req, res, next) => {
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

  router.post('/lifts/:id/status', async (req, res, next) => {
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

  router.put('/resorts/:id/snow', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const snow = await applySnowUpdate(db, req.params.id, req.body || {});
      res.json({ snow, resort_id: req.params.id });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/feed/test', async (req, res, next) => {
    try {
      const resortRow = await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const resort = hydrateResortRow(resortRow);
      const lifts = (await all(db, 'SELECT * FROM lifts WHERE resort_id = ?', resort.id)).map(hydrateLiftRow);
      const result = await fetchAndParseStatusFeed(resort, lifts);
      let applied = false;
      if (toBool(req.body?.apply) && result.ok && result.updates.length > 0) {
        const now = new Date();
        await transaction(db, async (txDb) => {
          for (const update of result.updates) {
            await run(txDb, 'UPDATE lifts SET status = ?, updated_at = ? WHERE id = ? AND resort_id = ?', update.status, nowIso(now), update.lift_id, resort.id);
          }
        });
        await recalculateResortWaitStates(db, resort.id, { now });
        applied = true;
      }
      res.json({ ...result, applied });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/rfid-key/rotate', async (req, res, next) => {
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

  router.get('/resorts/:id/seed-tokens', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const detail = await getAdminResortDetail(db, req.params.id);
      res.json({
        tokens: detail.seed_tokens.map((token) => decorateToken(token, detail.seed_observation_counts_by_lift)),
        lift_counts: detail.seed_observation_counts_by_lift,
        lifts: detail.lifts.map((lift) => ({ id: lift.id, name: lift.name })),
        qr_path_prefix: '/?seed_token=',
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/seed-tokens', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const token = await createSeedTokenRecord(db, req.params.id, req.body || {});
      res.status(201).json({ token: decorateToken(token, {}) });
    } catch (error) {
      next(error);
    }
  });

  router.put('/seed-tokens/:id', async (req, res, next) => {
    try {
      const token = await get(db, 'SELECT * FROM instructor_seed_tokens WHERE id = ?', req.params.id);
      if (!token) throw httpError(404, 'Seed token not found.');
      assertResortAccess(req.user, token.resort_id);
      const nextActive = req.body?.is_active !== undefined ? (toBool(req.body.is_active) ? 1 : 0) : token.is_active;
      const nextLabel = req.body?.group_label !== undefined ? String(req.body.group_label).trim() : token.group_label;
      if (!nextLabel) throw httpError(400, 'group_label cannot be empty.');
      await run(db, 'UPDATE instructor_seed_tokens SET is_active = ?, group_label = ? WHERE id = ?', nextActive, nextLabel, token.id);
      const updated = await get(db, 'SELECT * FROM instructor_seed_tokens WHERE id = ?', token.id);
      res.json({ token: decorateToken(updated, {}) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/seed-tokens/:id', async (req, res, next) => {
    try {
      const token = await get(db, 'SELECT * FROM instructor_seed_tokens WHERE id = ?', req.params.id);
      if (!token) throw httpError(404, 'Seed token not found.');
      assertResortAccess(req.user, token.resort_id);
      await run(db, 'DELETE FROM instructor_seed_tokens WHERE id = ?', token.id);
      res.json({ ok: true, id: token.id });
    } catch (error) {
      next(error);
    }
  });

  router.get('/resorts/:id/sponsors', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const sponsors = (await all(db, 'SELECT * FROM sponsored_placements WHERE resort_id = ? ORDER BY created_at DESC', req.params.id)).map(decorateSponsor);
      res.json({ sponsors });
    } catch (error) {
      next(error);
    }
  });

  router.post('/resorts/:id/sponsors', async (req, res, next) => {
    try {
      await getResortRow(req.params.id);
      assertResortAccess(req.user, req.params.id);
      const sponsor = await createSponsorRecord(db, req.params.id, req.body || {});
      res.status(201).json({ sponsor: decorateSponsor(sponsor) });
    } catch (error) {
      next(error);
    }
  });

  router.put('/sponsors/:id', async (req, res, next) => {
    try {
      const sponsor = await get(db, 'SELECT * FROM sponsored_placements WHERE id = ?', req.params.id);
      if (!sponsor) throw httpError(404, 'Sponsor placement not found.');
      assertResortAccess(req.user, sponsor.resort_id);
      const updated = await updateSponsorRecord(db, sponsor.id, req.body || {});
      res.json({ sponsor: decorateSponsor(updated) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/sponsors/:id', async (req, res, next) => {
    try {
      const sponsor = await get(db, 'SELECT * FROM sponsored_placements WHERE id = ?', req.params.id);
      if (!sponsor) throw httpError(404, 'Sponsor placement not found.');
      assertResortAccess(req.user, sponsor.resort_id);
      await run(db, 'DELETE FROM sponsored_placements WHERE id = ?', sponsor.id);
      res.json({ ok: true, id: sponsor.id });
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

  router.post('/users', requireSuperAdmin, async (req, res, next) => {
    try {
      const user = await createAdminUser(db, {
        email: req.body?.email,
        password: req.body?.password,
        role: req.body?.role,
        assignedResortId: req.body?.assigned_resort_id || null,
      });
      res.status(201).json({ user: safeUser(user) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
