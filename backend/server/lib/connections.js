// Resolve which lifts can be reached after riding a given lift.

import { all, get, run, transaction } from './db.js';
import { httpError, nowIso, uuid } from './util.js';

export const CONNECTION_STATUSES = ['open', 'closed'];

const CONNECTION_SELECT = `
  SELECT
    c.id, c.from_lift_id, c.to_lift_id, c.status, c.label, c.notes, c.created_at, c.updated_at,
    fl.name AS from_lift_name, fl.resort_id AS from_resort_id, fr.name AS from_resort_name,
    tl.name AS to_lift_name, tl.resort_id AS to_resort_id, tl.status AS to_lift_status, tr.name AS to_resort_name
  FROM lift_connections c
  JOIN lifts fl ON fl.id = c.from_lift_id
  JOIN resorts fr ON fr.id = fl.resort_id
  JOIN lifts tl ON tl.id = c.to_lift_id
  JOIN resorts tr ON tr.id = tl.resort_id
`;

function normalizeStatus(value, fallback = 'open') {
  const status = String(value ?? fallback).trim().toLowerCase();
  if (!CONNECTION_STATUSES.includes(status)) {
    throw httpError(400, 'status must be open or closed.');
  }
  return status;
}

function normalizeText(value, maxLength) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.slice(0, maxLength);
}

async function requireLift(db, liftId, label) {
  const id = String(liftId || '').trim();
  if (!id) throw httpError(400, `${label} is required.`);
  const lift = await get(
    db,
    'SELECT l.id, l.name, l.resort_id, l.status, l.next_lift_mode, r.name AS resort_name FROM lifts l JOIN resorts r ON r.id = l.resort_id WHERE l.id = ?',
    id
  );
  if (!lift) throw httpError(400, `${label} '${id}' does not exist.`);
  return lift;
}

export async function getConnection(db, id) {
  return (await get(db, `${CONNECTION_SELECT} WHERE c.id = ?`, id)) || null;
}

export async function listConnections(db, { fromResortId = null } = {}) {
  if (fromResortId) {
    return all(db, `${CONNECTION_SELECT} WHERE fl.resort_id = ? ORDER BY fr.name ASC, fl.name ASC, tr.name ASC, tl.name ASC`, fromResortId);
  }
  return all(db, `${CONNECTION_SELECT} ORDER BY fr.name ASC, fl.name ASC, tr.name ASC, tl.name ASC`);
}

export async function createConnection(db, body = {}, { now = new Date() } = {}) {
  const fromLift = await requireLift(db, body.from_lift_id, 'from_lift_id');
  const toLift = await requireLift(db, body.to_lift_id, 'to_lift_id');
  if (fromLift.id === toLift.id) throw httpError(400, 'A lift cannot connect to itself.');
  const existing = await get(db, 'SELECT id FROM lift_connections WHERE from_lift_id = ? AND to_lift_id = ?', fromLift.id, toLift.id);
  if (existing) throw httpError(409, 'That connection already exists.');
  const status = normalizeStatus(body.status, 'open');
  const label = normalizeText(body.label, 160);
  const notes = normalizeText(body.notes, 1000);
  const id = uuid();
  const timestamp = nowIso(now);
  await run(
    db,
    'INSERT INTO lift_connections (id, from_lift_id, to_lift_id, status, label, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, fromLift.id, toLift.id, status, label, notes, timestamp, timestamp
  );
  return getConnection(db, id);
}

export async function updateConnection(db, id, patch = {}, { now = new Date() } = {}) {
  const existing = await get(db, 'SELECT * FROM lift_connections WHERE id = ?', id);
  if (!existing) throw httpError(404, 'Connection not found.');
  const fromLift = patch.from_lift_id !== undefined
    ? await requireLift(db, patch.from_lift_id, 'from_lift_id')
    : await requireLift(db, existing.from_lift_id, 'from_lift_id');
  const toLift = patch.to_lift_id !== undefined
    ? await requireLift(db, patch.to_lift_id, 'to_lift_id')
    : await requireLift(db, existing.to_lift_id, 'to_lift_id');
  if (fromLift.id === toLift.id) throw httpError(400, 'A lift cannot connect to itself.');
  if (fromLift.id !== existing.from_lift_id || toLift.id !== existing.to_lift_id) {
    const duplicate = await get(
      db,
      'SELECT id FROM lift_connections WHERE from_lift_id = ? AND to_lift_id = ? AND id <> ?',
      fromLift.id, toLift.id, id
    );
    if (duplicate) throw httpError(409, 'That connection already exists.');
  }
  const status = patch.status !== undefined ? normalizeStatus(patch.status) : existing.status;
  const label = patch.label !== undefined ? normalizeText(patch.label, 160) : existing.label;
  const notes = patch.notes !== undefined ? normalizeText(patch.notes, 1000) : existing.notes;
  await run(
    db,
    'UPDATE lift_connections SET from_lift_id = ?, to_lift_id = ?, status = ?, label = ?, notes = ?, updated_at = ? WHERE id = ?',
    fromLift.id, toLift.id, status, label, notes, nowIso(now), id
  );
  return getConnection(db, id);
}

export async function deleteConnection(db, id) {
  const existing = await get(db, 'SELECT id FROM lift_connections WHERE id = ?', id);
  if (!existing) throw httpError(404, 'Connection not found.');
  await run(db, 'DELETE FROM lift_connections WHERE id = ?', id);
  return { ok: true, id };
}

/**
 * Next-lift choices after riding fromLiftId.
 * - auto: any lift at the same mountain, plus every open connection destination.
 * - custom: only destinations of open connections from this lift.
 * Destination lifts are returned even if closed; routing filters to open lifts.
 */
export function normalizeLiftIdList(value, label = 'accessible_lift_ids') {
  if (value === undefined || value === null) return [];
  let list = value;
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (!trimmed) return [];
    try { list = JSON.parse(trimmed); } catch { list = trimmed.split(',').map((item) => item.trim()).filter(Boolean); }
  }
  if (!Array.isArray(list)) throw httpError(400, `${label} must be an array of lift IDs.`);
  return [...new Set(list.map((item) => String(item || '').trim()).filter(Boolean))];
}

/**
 * Replace the explicit next-lift choices for one lift.
 * Checked destinations become open connections; removed ones are deleted.
 * The lift switches to custom mode so only these checked lifts are accessible.
 */
export async function replaceLiftConnections(db, fromLiftId, toLiftIds, { now = new Date() } = {}) {
  const ids = normalizeLiftIdList(toLiftIds);
  const timestamp = nowIso(now);
  await transaction(db, async (txDb) => {
    const fromLift = await get(txDb, 'SELECT id, resort_id FROM lifts WHERE id = ?', fromLiftId);
    if (!fromLift) throw httpError(404, 'Lift not found.');
    if (ids.includes(fromLift.id)) throw httpError(400, 'A lift cannot connect to itself.');
    for (const toId of ids) {
      const toLift = await get(txDb, 'SELECT id FROM lifts WHERE id = ?', toId);
      if (!toLift) throw httpError(400, `Lift '${toId}' does not exist.`);
    }
    const existing = await all(txDb, 'SELECT id, to_lift_id, status, label, notes FROM lift_connections WHERE from_lift_id = ?', fromLift.id);
    const existingByTo = new Map(existing.map((row) => [row.to_lift_id, row]));
    const wanted = new Set(ids);
    for (const row of existing) {
      if (!wanted.has(row.to_lift_id)) {
        await run(txDb, 'DELETE FROM lift_connections WHERE id = ?', row.id);
      }
    }
    for (const toId of ids) {
      const current = existingByTo.get(toId);
      if (current) {
        if (current.status !== 'open') {
          await run(txDb, 'UPDATE lift_connections SET status = ?, updated_at = ? WHERE id = ?', 'open', timestamp, current.id);
        }
      } else {
        await run(
          txDb,
          'INSERT INTO lift_connections (id, from_lift_id, to_lift_id, status, label, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          uuid(), fromLift.id, toId, 'open', null, null, timestamp, timestamp
        );
      }
    }
    await run(txDb, "UPDATE lifts SET next_lift_mode = 'custom', updated_at = ? WHERE id = ?", timestamp, fromLift.id);
  });
}

export async function resolveNextLiftChoices(db, fromLiftId) {
  const fromLift = await get(db, 'SELECT * FROM lifts WHERE id = ?', fromLiftId);
  if (!fromLift) return null;
  const openDestinations = await all(
    db,
    `SELECT c.to_lift_id AS lift_id
       FROM lift_connections c
       JOIN lifts tl ON tl.id = c.to_lift_id
      WHERE c.from_lift_id = ? AND c.status = 'open'`,
    fromLift.id
  );
  const ids = [];
  if (fromLift.next_lift_mode !== 'custom') {
    const sameResort = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', fromLift.resort_id);
    for (const row of sameResort) ids.push(row.id);
  }
  for (const row of openDestinations) ids.push(row.lift_id);
  return { fromLift, liftIds: [...new Set(ids)] };
}
