// Restricted app API routes for board, resorts, zones, presence, observations, routing, RFID, and contact.

import express from 'express';
import { all, get, parseJsonColumn, run } from '../lib/db.js';
import { buildBoard, buildResortList, buildWidgetSummary } from '../lib/board.js';
import { insertObservation, recalculateLiftWaitState, recalculateResortWaitStates, OUTLIER_MAX_SECONDS, OUTLIER_MIN_SECONDS } from '../lib/forecast.js';
import { processObservationBatch } from '../lib/ingest.js';
import { zeroPiiIngestMiddleware } from '../lib/privacy.js';
import { recommendRoutes } from '../lib/routing.js';
import { hashApiKey, safeKeyEquals } from '../lib/auth.js';
import { triggerSnowRefresh } from '../lib/snow.js';
import { evaluateObservationForPrediction, recordPresence } from '../lib/analytics.js';
import { clamp, nowIso } from '../lib/util.js';
import { appSessionHandler, requireDataAccess } from '../lib/apiAccess.js';
import { normalizeQueueMode } from '../lib/queue.js';

function parseResortIds(query) {
  const raw = query.resorts || query.resort || '';
  if (!raw) return null;
  const ids = String(raw).split(',').map((id) => id.trim()).filter(Boolean);
  return ids.length > 0 ? [...new Set(ids)] : null;
}

function refreshSnowInBackground(db, req) {
  if (req.app.locals.backgroundSnowRefresh === false) return;
  triggerSnowRefresh(db, { fetchImpl: req.app.locals.snowFetch || null }).catch(() => {});
}

export function createPublicRouter(db) {
  const router = express.Router();
  const readAccess = requireDataAccess(db, 'read');
  const ingestAccess = requireDataAccess(db, 'ingest');

  // First-party app clients exchange an allowed Origin for a short-lived token.
  router.post('/app/session', appSessionHandler());

  // Public contact form. The message is saved for the super admin dashboard
  // and forwarded to the operator inbox by email when email is configured.
  router.post('/contact', async (req, res, next) => {
    try {
      const service = req.app.locals.contactService;
      await service.submit(db, req.body || {}, { clientIp: req.ip, now: new Date() });
      res.status(201).json({
        ok: true,
        message: 'Thanks. Your message was sent to the vrtIQ team.',
      });
    } catch (error) {
      if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
      next(error);
    }
  });

  router.get('/resorts', readAccess, async (req, res) => {
    refreshSnowInBackground(db, req);
    res.json({ resorts: await buildResortList(db), generated_at: nowIso() });
  });

  router.get('/board', readAccess, async (req, res) => {
    refreshSnowInBackground(db, req);
    const resortIds = parseResortIds(req.query);
    res.json(await buildBoard(db, { resortIds }));
  });

  router.get('/widget/summary', readAccess, async (req, res) => {
    refreshSnowInBackground(db, req);
    const resortIds = parseResortIds(req.query);
    res.json(await buildWidgetSummary(db, { resortIds }));
  });

  router.get('/tracking/zones', readAccess, async (req, res) => {
    const resorts = (await all(db, 'SELECT id, name, region, timezone, pass_tier, base_elevation_ft, summit_elevation_ft, perimeter_polygon FROM resorts WHERE is_active = 1 ORDER BY name')).map((row) => ({
      id: row.id,
      name: row.name,
      region: row.region,
      timezone: row.timezone,
      pass_tier: row.pass_tier,
      base_elevation_ft: Number(row.base_elevation_ft) || 0,
      summit_elevation_ft: Number(row.summit_elevation_ft) || 0,
      perimeter_polygon: parseJsonColumn(row.perimeter_polygon, null),
    }));
    const lifts = (await all(db, 'SELECT id, resort_id, name, status, lift_type, next_lift_mode, queue_mode, vertical_feet, ride_time_minutes, queue_entry_geofence, chair_load_geofence, top_unload_geofence FROM lifts ORDER BY name')).map((row) => ({
      id: row.id,
      resort_id: row.resort_id,
      name: row.name,
      status: row.status,
      lift_type: row.lift_type,
      next_lift_mode: row.next_lift_mode || 'auto',
      queue_mode: normalizeQueueMode(row.queue_mode),
      vertical_feet: Number(row.vertical_feet) || 0,
      ride_time_minutes: Number(row.ride_time_minutes) || 0,
      queue_entry_geofence: parseJsonColumn(row.queue_entry_geofence, null),
      chair_load_geofence: parseJsonColumn(row.chair_load_geofence, null),
      top_unload_geofence: parseJsonColumn(row.top_unload_geofence, null),
    }));
    const connections = (await all(db, 'SELECT id, from_lift_id, to_lift_id, status, label FROM lift_connections ORDER BY from_lift_id, to_lift_id')).map((row) => ({
      id: row.id,
      from_lift_id: row.from_lift_id,
      to_lift_id: row.to_lift_id,
      status: row.status,
      label: row.label || null,
    }));
    res.json({ resorts, lifts, connections, generated_at: nowIso() });
  });

  // Anonymous app presence heartbeat: powers app-use counts and the live
  // "who is on this lift" view in the admin area. Only a daily rotating hash
  // of the client key is stored.
  router.post('/app/presence', ingestAccess, async (req, res, next) => {
    try {
      const now = new Date();
      const result = await recordPresence(db, req.body || {}, { secret: req.app.locals.jwtSecret, now });
      // A phone motion report can change the lift status (open, hold, closed).
      // Recalculate waits for that mountain so the board and overflow forecasts
      // use the new status right away.
      const { changed_resort_ids: changedResortIds, ...payload } = result;
      if (req.app.locals.inlineWaitRecalculation !== false) {
        for (const resortId of changedResortIds || []) {
          await recalculateResortWaitStates(db, resortId, { now });
        }
      }
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.post('/observations/batch', ingestAccess, zeroPiiIngestMiddleware, async (req, res) => {
    const count = req.observationIngressCount || 0;
    if (!Array.isArray(req.body?.observations) || count === 0) {
      return res.status(400).json({ error: 'observations must be a non-empty array.' });
    }
    const batchLimit = Number(req.app.locals.observationBatchLimit) || 500;
    if (count > batchLimit) {
      return res.status(413).json({ error: `A batch can contain at most ${batchLimit} observations.` });
    }
    const summary = await processObservationBatch(db, req.sanitizedObservations, {
      preSanitized: true,
      recalculate: req.app.locals.inlineWaitRecalculation !== false,
    });
    res.json(summary);
  });

  router.post('/routing/recommend', readAccess, async (req, res, next) => {
    try {
      const resortId = String(req.body?.resort_id || '').trim();
      const fromLiftId = String(req.body?.from_lift_id || '').trim();
      if (!resortId && !fromLiftId) return res.status(400).json({ error: 'resort_id or from_lift_id is required.' });
      const goal = String(req.body?.goal || 'balanced');
      const requestedCount = req.body?.count ?? req.body?.rider_count ?? 1;
      const count = clamp(Math.floor(Number(requestedCount) || 1), 1, 500);
      const preview = req.body?.preview === true;
      const result = await recommendRoutes(db, { resortId: resortId || null, fromLiftId: fromLiftId || null, goal, count, persist: !preview });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/integrations/rfid-throughput', async (req, res) => {
    const liftId = String(req.body?.lift_id || '').trim();
    if (!liftId) return res.status(400).json({ error: 'lift_id is required.' });
    const lift = await get(db, 'SELECT * FROM lifts WHERE id = ?', liftId);
    if (!lift) return res.status(404).json({ error: 'Lift not found.' });
    if (req.body?.resort_id && req.body.resort_id !== lift.resort_id) {
      return res.status(400).json({ error: 'resort_id does not match the lift.' });
    }
    const resort = await get(db, 'SELECT * FROM resorts WHERE id = ?', lift.resort_id);
    if (!resort?.rfid_api_key_hash) {
      return res.status(401).json({ error: 'RFID throughput integration is not enabled for this resort.' });
    }
    const headerKey = req.headers['x-rfid-api-key'] || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '');
    if (!headerKey || !safeKeyEquals(hashApiKey(headerKey), resort.rfid_api_key_hash)) {
      return res.status(401).json({ error: 'Invalid RFID API key.' });
    }
    const scans = Number(req.body?.scans_per_minute);
    if (!Number.isFinite(scans) || scans <= 0 || scans > 100000) {
      return res.status(400).json({ error: 'scans_per_minute must be a number greater than 0.' });
    }
    const capacityPerMinute = Number(lift.uphill_capacity_per_hour) / 60;
    const ratio = capacityPerMinute > 0 ? scans / capacityPerMinute : 0;
    const derivedWaitSeconds = clamp(Math.round(ratio * 6 * 60), OUTLIER_MIN_SECONDS, OUTLIER_MAX_SECONDS);
    const derivedWaitMinutes = Number((derivedWaitSeconds / 60).toFixed(2));
    const now = new Date();
    const inserted = await insertObservation(db, {
      observation_id: undefined,
      lift_id: lift.id,
      observed_at_utc: nowIso(now),
      wait_seconds: derivedWaitSeconds,
      source: 'rfid_scan',
      is_offline_backfill: false,
    });
    await evaluateObservationForPrediction(db, {
      observationId: inserted.id,
      liftId: lift.id,
      resortId: resort.id,
      observedAtUtc: nowIso(now),
      waitSeconds: derivedWaitSeconds,
      now,
    });
    const state = await recalculateLiftWaitState(db, lift.id, { now });
    res.json({
      ok: true,
      resort_id: resort.id,
      lift_id: lift.id,
      lift_name: lift.name,
      scans_per_minute: scans,
      capacity_per_minute: Number(capacityPerMinute.toFixed(2)),
      derived_wait_seconds: derivedWaitSeconds,
      derived_wait_minutes: derivedWaitMinutes,
      state: {
        displayed_wait_minutes: state.displayed_wait_minutes,
        predicted_arrival_wait_minutes: state.predicted_arrival_wait_minutes,
        data_mode: state.data_mode,
        confidence_score: state.confidence_score,
        provenance_label: state.provenance_label,
        updated_at: state.updated_at,
      },
    });
  });

  return router;
}
