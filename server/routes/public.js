import express from 'express';
import { all, get, parseJsonColumn, run } from '../lib/db.js';
import { buildBoard, buildResortList, buildWidgetSummary, hydrateResortRow, getSponsorRow } from '../lib/board.js';
import { ageObservationsForStaleness, insertObservation, recalculateLiftWaitState, OUTLIER_MAX_SECONDS, OUTLIER_MIN_SECONDS } from '../lib/forecast.js';
import { processObservationBatch } from '../lib/ingest.js';
import { zeroPiiIngestMiddleware } from '../lib/privacy.js';
import { recommendRoutes } from '../lib/routing.js';
import { hashApiKey, safeKeyEquals } from '../lib/auth.js';
import { clamp, nowIso } from '../lib/util.js';

function parseResortIds(query) {
  const raw = query.resorts || query.resort || '';
  if (!raw) return null;
  const ids = String(raw).split(',').map((id) => id.trim()).filter(Boolean);
  return ids.length > 0 ? [...new Set(ids)] : null;
}

export function createPublicRouter(db) {
  const router = express.Router();

  router.get('/resorts', async (req, res) => {
    res.json({ resorts: await buildResortList(db), generated_at: nowIso() });
  });

  router.get('/board', async (req, res) => {
    const resortIds = parseResortIds(req.query);
    res.json(await buildBoard(db, { resortIds }));
  });

  router.get('/widget/summary', async (req, res) => {
    const resortIds = parseResortIds(req.query);
    res.json(await buildWidgetSummary(db, { resortIds }));
  });

  router.get('/tracking/zones', async (req, res) => {
    const resorts = (await all(db, 'SELECT id, name, region, timezone, pass_tier, perimeter_polygon FROM resorts WHERE is_active = 1 ORDER BY name')).map((row) => ({
      id: row.id,
      name: row.name,
      region: row.region,
      timezone: row.timezone,
      pass_tier: row.pass_tier,
      perimeter_polygon: parseJsonColumn(row.perimeter_polygon, null),
    }));
    const lifts = (await all(db, 'SELECT id, resort_id, name, status, lift_type, queue_entry_geofence, chair_load_geofence, top_unload_geofence FROM lifts ORDER BY name')).map((row) => ({
      id: row.id,
      resort_id: row.resort_id,
      name: row.name,
      status: row.status,
      lift_type: row.lift_type,
      queue_entry_geofence: parseJsonColumn(row.queue_entry_geofence, null),
      chair_load_geofence: parseJsonColumn(row.chair_load_geofence, null),
      top_unload_geofence: parseJsonColumn(row.top_unload_geofence, null),
    }));
    res.json({ resorts, lifts, generated_at: nowIso() });
  });

  router.post('/seed-tokens/validate', async (req, res) => {
    const tokenCode = String(req.body?.token_code || '').trim().toUpperCase();
    if (!tokenCode) return res.json({ valid: false, error: 'Token code is required.' });
    const token = await get(
      db,
      `SELECT t.*, r.name AS resort_name FROM instructor_seed_tokens t JOIN resorts r ON r.id = t.resort_id WHERE t.token_code = ?`,
      tokenCode
    );
    if (!token || !token.is_active) return res.json({ valid: false, error: 'This seed token is not active.' });
    await run(db, 'UPDATE instructor_seed_tokens SET activation_count = activation_count + 1 WHERE id = ?', token.id);
    const updated = await get(db, 'SELECT activation_count FROM instructor_seed_tokens WHERE id = ?', token.id);
    res.json({
      valid: true,
      token_code: token.token_code,
      resort_id: token.resort_id,
      resort_name: token.resort_name,
      group_label: token.group_label,
      activation_count: updated.activation_count,
      source: 'instructor_seed',
    });
  });

  router.post('/observations/batch', zeroPiiIngestMiddleware, async (req, res) => {
    const count = req.observationIngressCount || 0;
    if (!Array.isArray(req.body?.observations) || count === 0) {
      return res.status(400).json({ error: 'observations must be a non-empty array.' });
    }
    if (count > 500) {
      return res.status(413).json({ error: 'A batch can contain at most 500 observations.' });
    }
    const summary = await processObservationBatch(db, req.sanitizedObservations, { preSanitized: true });
    res.json(summary);
  });

  router.post('/routing/recommend', async (req, res, next) => {
    try {
      const resortId = String(req.body?.resort_id || '').trim();
      if (!resortId) return res.status(400).json({ error: 'resort_id is required.' });
      const goal = String(req.body?.goal || 'balanced');
      const requestedCount = req.body?.count ?? req.body?.rider_count ?? 1;
      const count = clamp(Math.floor(Number(requestedCount) || 1), 1, 500);
      // Simulator runs and other previews compute assignments without writing
      // active routed riders into the live anti-herding window.
      const preview = req.body?.preview === true || req.body?.simulate === true;
      const result = await recommendRoutes(db, { resortId, goal, count, persist: !preview });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/sponsors/:id/impression', async (req, res) => {
    const sponsor = await getSponsorRow(db, req.params.id);
    if (!sponsor) return res.status(404).json({ error: 'Sponsor placement not found.' });
    await run(db, 'UPDATE sponsored_placements SET impressions = impressions + 1 WHERE id = ?', sponsor.id);
    const updated = await getSponsorRow(db, sponsor.id);
    res.json({ ok: true, sponsor_id: sponsor.id, impressions: updated.impressions });
  });

  router.post('/sponsors/:id/click', async (req, res) => {
    const sponsor = await getSponsorRow(db, req.params.id);
    if (!sponsor) return res.status(404).json({ error: 'Sponsor placement not found.' });
    await run(db, 'UPDATE sponsored_placements SET clicks = clicks + 1 WHERE id = ?', sponsor.id);
    const updated = await getSponsorRow(db, sponsor.id);
    res.json({ ok: true, sponsor_id: sponsor.id, clicks: updated.clicks, cta_url: updated.cta_url });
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
    // Apply the same 15s..7200s outlier bounds as every other observation.
    const derivedWaitSeconds = clamp(Math.round(ratio * 6 * 60), OUTLIER_MIN_SECONDS, OUTLIER_MAX_SECONDS);
    const derivedWaitMinutes = Number((derivedWaitSeconds / 60).toFixed(2));
    const now = new Date();
    await insertObservation(db, {
      observation_id: undefined,
      lift_id: lift.id,
      observed_at_utc: nowIso(now),
      wait_seconds: derivedWaitSeconds,
      source: 'rfid_scan',
      is_offline_backfill: false,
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

  router.post('/simulator/staleness', async (req, res) => {
    const liftId = req.body?.lift_id ? String(req.body.lift_id) : null;
    const resortId = req.body?.resort_id ? String(req.body.resort_id) : null;
    const minutes = clamp(Number(req.body?.minutes) || 16, 1, 180);
    if (liftId) {
      const result = await ageObservationsForStaleness(db, liftId, { minutes });
      if (!result) return res.status(404).json({ error: 'Lift not found.' });
      return res.json({ ok: true, ...result });
    }
    if (resortId) {
      const lifts = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resortId);
      if (lifts.length === 0) return res.status(404).json({ error: 'Resort not found or has no lifts.' });
      const results = [];
      for (const lift of lifts) {
        const result = await ageObservationsForStaleness(db, lift.id, { minutes });
        if (result) results.push(result);
      }
      return res.json({ ok: true, resort_id: resortId, results });
    }
    res.status(400).json({ error: 'lift_id or resort_id is required.' });
  });

  return router;
}
