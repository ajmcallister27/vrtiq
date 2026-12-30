// Open runs and lifts from a resort website trail report.
// Summit at Snoqualmie's Mountain Report page loads its trail data from the
// public /api/reportpal endpoint. The scraper reads the report page, finds the
// resort code in the page, and stores every run and lift with the fields the
// resort publishes. Scraping runs on the server, so phones make no extra
// requests.

import { all, batch, get, parseJsonColumn, run, transaction } from './db.js';
import { assertFeedUrlAllowed, validateFeedUrl } from './feed.js';
import { httpError, nowIso, slugify, uuid } from './util.js';
import { recalculateResortWaitStates } from './forecast.js';
import { updateLiftOperatingState } from './liftStatus.js';
import {
  AUTO_LIFT_DEFAULTS,
  buildAutoLiftGeofences,
  buildFallbackLiftGeofences,
  generateDefaultCurves,
} from './liftDefaults.js';
import {
  liftKeyForName,
  matchExistingLift,
  normalizeAreaKey,
  normalizeRunName,
  servedLiftKeysForRun,
} from './liftRuns.js';
import { getLiftFacts } from './liftFacts.js';
import { getLiftGeofences } from './liftGeofences.js';

export { normalizeAreaKey } from './liftRuns.js';

export const RUNS_FEED_TYPES = ['manual', 'reportpal'];
export const RUN_KINDS = ['trail', 'non_designated_trail', 'terrain_park', 'pipe', 'gate'];
export const RUN_DIFFICULTY_LABELS = Object.freeze({
  green: 'Beginner',
  blue: 'Intermediate',
  black: 'Advanced',
  double_black: 'Expert',
  terrain_park: 'Terrain park',
  gate: 'Gate',
});
export const RUNS_USER_AGENT = 'vrtIQ/2.0 (https://vrtiq.com; ajmcallister27@gmail.com)';
export const RUNS_SYNC_MINUTES = 15;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const RUNS_FETCH_TIMEOUT_MS = 8000;

const DIFFICULTY_RULES = [
  { test: /expert|double[\s_-]*black|extreme/i, difficulty: 'double_black', label: 'Expert' },
  { test: /advanced|single[\s_-]*black|\bblack\b/i, difficulty: 'black', label: 'Advanced' },
  { test: /intermediate|\bblue\b/i, difficulty: 'blue', label: 'Intermediate' },
  { test: /novice|beginner|easiest|\bgreen\b/i, difficulty: 'green', label: 'Beginner' },
  { test: /terrain[\s_-]*park/i, difficulty: 'terrain_park', label: 'Terrain park' },
  { test: /\bgate\b/i, difficulty: 'gate', label: 'Gate' },
];

export function normalizeRunsFeedType(value, fallback = 'manual') {
  const type = String(value || '').trim().toLowerCase();
  return RUNS_FEED_TYPES.includes(type) ? type : fallback;
}

export function normalizeRunStatus(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return 'unknown';
  return raw.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
}

export function normalizeRunDifficulty(rawDifficulty, icon = null) {
  const raw = rawDifficulty === null || rawDifficulty === undefined ? '' : String(rawDifficulty).trim();
  const iconText = icon ? String(icon).trim() : '';
  const text = `${raw} ${iconText}`.trim();
  for (const rule of DIFFICULTY_RULES) {
    if (rule.test.test(text)) {
      return { difficulty: rule.difficulty, difficulty_label: rule.label };
    }
  }
  if (!raw) return { difficulty: null, difficulty_label: null };
  return {
    difficulty: null,
    difficulty_label: raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
  };
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  return [];
}

function optionalBool(value) {
  if (value === true || value === 1 || value === 'true' || value === '1') return true;
  if (value === false || value === 0 || value === 'false' || value === '0') return false;
  return null;
}

function optionalText(value) {
  if (value === null || value === undefined) return null;
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  const text = typeof value === 'string' ? value.trim() : String(value);
  return text || null;
}

function normalizeFeatures(value) {
  return asArray(value)
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return optionalText(item.name || item.label || item.icon);
      return null;
    })
    .filter(Boolean);
}

export function extractReportPalResortCode(html) {
  const text = String(html || '');
  const tags = text.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/\bname\s*=\s*["']resortCode["']/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (content?.[1]?.trim()) return content[1].trim();
  }
  const inScript = /"resortPalQueryParams"\s*:\s*\{[^}]*"resortName"\s*:\s*"([^"]+)"/i.exec(text);
  return inScript?.[1]?.trim() || null;
}

export function buildReportPalApiUrl(pageUrl, html) {
  const code = extractReportPalResortCode(html);
  if (!code) throw new Error('Could not find the resort report code on the runs page.');
  let origin;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    throw new Error('Runs page URL is not valid.');
  }
  const endpoint = new URL('/api/reportpal', origin);
  endpoint.searchParams.set('resortName', code);
  endpoint.searchParams.set('useReportPal', 'true');
  return endpoint.toString();
}

function findReportPalArea(payload, areaName) {
  if (!payload || typeof payload !== 'object') throw new Error('Runs report is not valid JSON.');
  const areas = asArray(payload?.facilities?.areas?.area ?? payload?.facilities?.areas);
  const wanted = normalizeAreaKey(areaName);
  if (!wanted) throw new Error('Runs area name is required.');
  const area = areas.find((item) => normalizeAreaKey(item?.name) === wanted);
  if (!area) {
    const available = areas.map((item) => item?.name).filter(Boolean).join(', ');
    throw new Error(`Runs area '${areaName}' was not found on the resort trail report.${available ? ` Available areas: ${available}.` : ''}`);
  }
  return area;
}

export function normalizeReportLiftStatus(value) {
  const raw = normalizeRunStatus(value);
  if (['open', 'closed', 'hold', 'wind_hold'].includes(raw)) return raw;
  if (/wind/.test(raw)) return 'wind_hold';
  if (/hold|pause/.test(raw)) return 'hold';
  if (/open|operating/.test(raw)) return 'open';
  if (/closed|close/.test(raw)) return 'closed';
  return raw || 'unknown';
}

export function normalizeReportLiftType(entry) {
  const text = `${entry?.type || ''} ${entry?.liftIcon || ''} ${normalizeFeatures(entry?.featureIcons).join(' ')}`.toLowerCase();
  if (/magic\s*carpet|conveyor/.test(text)) return 'magic_carpet';
  if (/gondola|tram|aerial/.test(text)) return 'gondola';
  const capacity = Number(entry?.capacity) || 0;
  if (/detachable|high[- ]?speed/.test(text)) return capacity >= 6 ? 'six_pack' : 'high_speed_quad';
  if (capacity >= 6) return 'six_pack';
  if (/surface|tow|platter|t[- ]?bar|pony/.test(text)) return 'surface';
  return 'fixed_grip';
}

/**
 * Parse the ReportPal lift list for one mountain area. Returns every lift with
 * the published type, status, capacity, icons, comments, and extra fields.
 */
export function parseReportPalLifts(payload, { areaName } = {}) {
  const area = findReportPalArea(payload, areaName);
  const sourceUpdatedAt = optionalText(payload.liftsUpdated || payload.updated);
  const entries = asArray(area?.lifts?.lift);
  const handledKeys = new Set([
    'name', 'status', 'type', 'capacity', 'liftIcon', 'featureIcons', 'comment',
    'openTime', 'closeTime', 'nightStatus', 'skierWaitTime', 'scenicWaitTime',
  ]);
  const lifts = [];
  const seenKeys = new Set();
  let sortOrder = 0;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const name = optionalText(entry.name);
    if (!name) continue;
    const liftKey = liftKeyForName(name);
    if (!liftKey || seenKeys.has(liftKey)) continue;
    seenKeys.add(liftKey);
    const details = {};
    for (const [key, value] of Object.entries(entry)) {
      if (handledKeys.has(key)) continue;
      if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue;
      details[key] = value;
    }
    const openTime = optionalText(entry.openTime);
    const closeTime = optionalText(entry.closeTime);
    const nightStatus = optionalText(entry.nightStatus);
    const skierWaitTime = optionalText(entry.skierWaitTime);
    const scenicWaitTime = optionalText(entry.scenicWaitTime);
    if (openTime) details.open_time = openTime;
    if (closeTime) details.close_time = closeTime;
    if (nightStatus) details.night_status = nightStatus;
    if (skierWaitTime) details.skier_wait_time = skierWaitTime;
    if (scenicWaitTime) details.scenic_wait_time = scenicWaitTime;
    const capacityNumber = Number(entry.capacity);
    lifts.push({
      lift_key: liftKey,
      name,
      lift_type: normalizeReportLiftType(entry),
      status: normalizeReportLiftStatus(entry.status),
      capacity: Number.isFinite(capacityNumber) && entry.capacity !== null && entry.capacity !== '' ? Math.round(capacityNumber) : null,
      lift_icon: optionalText(entry.liftIcon),
      features: normalizeFeatures(entry.featureIcons),
      comment: optionalText(entry.comment),
      area_name: optionalText(area.name) || String(areaName).trim(),
      sort_order: sortOrder,
      source_updated_at: sourceUpdatedAt,
      details,
    });
    sortOrder += 1;
  }

  return {
    area: optionalText(area.name) || String(areaName).trim(),
    updated_at: sourceUpdatedAt,
    lifts,
  };
}

/**
 * Parse the ReportPal trail report for one mountain area. Returns every trail,
 * non-designated trail, terrain park, and pipe with all published fields. Extra
 * fields are kept in details so no resort information is dropped.
 */
export function parseReportPalRuns(payload, { areaName } = {}) {
  const area = findReportPalArea(payload, areaName);
  const sourceUpdatedAt = optionalText(payload.trailsUpdated || payload.updated);
  const groups = [
    { kind: 'trail', entries: asArray(area?.trails?.trail) },
    { kind: 'non_designated_trail', entries: asArray(area?.nonDesignatedTrails?.trail) },
    { kind: 'terrain_park', entries: asArray(area?.freestyleTerrain?.parks?.park) },
    { kind: 'pipe', entries: asArray(area?.freestyleTerrain?.pipes?.pipe) },
  ];
  const handledKeys = new Set([
    'name', 'status', 'difficulty', 'difficultyIcon', 'groomed', 'nightStatus',
    'snowMaking', 'uphill', 'type', 'length', 'comment', 'featureIcons',
  ]);
  const runs = [];
  const seenKeys = new Set();
  let sortOrder = 0;

  for (const group of groups) {
    for (const entry of group.entries) {
      if (!entry || typeof entry !== 'object') continue;
      const name = optionalText(entry.name);
      if (!name) continue;
      const runKey = `${group.kind}:${name.toLowerCase().replace(/\s+/g, ' ').trim()}`;
      if (seenKeys.has(runKey)) continue;
      seenKeys.add(runKey);

      const status = normalizeRunStatus(entry.status);
      const { difficulty, difficulty_label: difficultyLabel } = normalizeRunDifficulty(entry.difficulty, entry.difficultyIcon);
      const details = {};
      for (const [key, value] of Object.entries(entry)) {
        if (handledKeys.has(key)) continue;
        if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue;
        details[key] = value;
      }
      if (entry.difficulty) details.source_difficulty = entry.difficulty;

      runs.push({
        run_key: runKey,
        name,
        kind: group.kind,
        status,
        difficulty,
        difficulty_label: difficultyLabel,
        groomed: optionalBool(entry.groomed),
        night_status: optionalText(entry.nightStatus),
        snow_making: optionalText(entry.snowMaking),
        uphill: optionalText(entry.uphill),
        run_type: optionalText(entry.type),
        length: optionalText(entry.length),
        comment: optionalText(entry.comment),
        features: normalizeFeatures(entry.featureIcons),
        details,
        area_name: optionalText(area.name) || String(areaName).trim(),
        sort_order: sortOrder,
        source_updated_at: sourceUpdatedAt,
      });
      sortOrder += 1;
    }
  }

  return {
    area: optionalText(area.name) || String(areaName).trim(),
    updated_at: sourceUpdatedAt,
    runs,
  };
}

async function fetchExternalText(urlString, {
  fetchImpl = null,
  accept = 'text/html, application/json;q=0.9, */*;q=0.5',
  allowLocalhost = process.env.NODE_ENV !== 'production',
  lookup = undefined,
  timeoutMs = RUNS_FETCH_TIMEOUT_MS,
  referer = null,
} = {}) {
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') throw new Error('Runs page fetch is not available.');
  let url;
  try {
    url = validateFeedUrl(urlString, { allowLocalhost });
  } catch (error) {
    throw new Error(error.message);
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      url = await assertFeedUrlAllowed(url, { allowLocalhost, lookup });
    } catch (error) {
      throw new Error(error.message);
    }
    const headers = { Accept: accept, 'User-Agent': RUNS_USER_AGENT };
    if (referer) headers.Referer = referer;
    let response;
    try {
      response = await fetchFn(url.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(`Runs page request failed: ${error.message}`);
    }
    if (!REDIRECT_STATUSES.has(response.status)) {
      if (!response.ok) throw new Error(`Runs page responded with HTTP ${response.status}.`);
      return { url: url.toString(), body: await response.text() };
    }
    const location = response.headers?.get?.('location');
    if (!location) throw new Error('Runs page redirected without a Location header.');
    if (hop === MAX_REDIRECTS) throw new Error('Runs page redirected too many times.');
    try {
      url = validateFeedUrl(new URL(location, url).toString(), { allowLocalhost });
    } catch (error) {
      throw new Error(`Runs page redirect blocked: ${error.message}`);
    }
  }
  throw new Error('Runs page redirected too many times.');
}

/**
 * Read a resort runs page. If the page is HTML, find the resort code it uses
 * and fetch its public ReportPal report feed. A direct JSON URL also works.
 */
export async function fetchReportPalReport(sourceUrl, options = {}) {
  const page = await fetchExternalText(sourceUrl, options);
  let payload = null;
  try {
    payload = JSON.parse(page.body);
  } catch {
    payload = null;
  }
  if (!payload) {
    const apiUrl = buildReportPalApiUrl(page.url, page.body);
    const api = await fetchExternalText(apiUrl, {
      ...options,
      accept: 'application/json',
      referer: page.url,
    });
    try {
      payload = JSON.parse(api.body);
    } catch {
      throw new Error('Runs report is not valid JSON.');
    }
  }
  if (!payload?.facilities?.areas) throw new Error('Runs report did not include trail areas.');
  return payload;
}

export function validateRunsFeedInput(input = {}, existing = null) {
  const rawType = input.runs_feed_type !== undefined ? input.runs_feed_type : (existing?.runs_feed_type ?? 'manual');
  const type = String(rawType || 'manual').trim().toLowerCase();
  if (!RUNS_FEED_TYPES.includes(type)) {
    throw httpError(400, `runs_feed_type must be one of: ${RUNS_FEED_TYPES.join(', ')}.`);
  }
  const rawUrl = input.runs_feed_url !== undefined ? input.runs_feed_url : (existing?.runs_feed_url ?? null);
  const urlText = rawUrl === null || rawUrl === undefined ? '' : String(rawUrl).trim();
  const rawArea = input.runs_feed_area !== undefined ? input.runs_feed_area : (existing?.runs_feed_area ?? null);
  const areaText = rawArea === null || rawArea === undefined ? '' : String(rawArea).trim();
  if (urlText) validateFeedUrl(urlText, { allowLocalhost: process.env.NODE_ENV !== 'production' });
  if (type !== 'manual' && !urlText) {
    throw httpError(400, 'runs_feed_url is required when runs_feed_type is not manual.');
  }
  if (type === 'reportpal' && !areaText) {
    throw httpError(400, 'runs_feed_area is required when runs_feed_type is reportpal.');
  }
  return {
    runs_feed_type: type,
    runs_feed_url: urlText || null,
    runs_feed_area: areaText || null,
  };
}

export function serializeRunRow(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind || 'trail',
    status: normalizeRunStatus(row.status),
    difficulty: row.difficulty || null,
    difficulty_label: row.difficulty_label || null,
    groomed: row.groomed === null || row.groomed === undefined ? null : Boolean(row.groomed),
    night_status: row.night_status || null,
    snow_making: row.snow_making || null,
    uphill: row.uphill || null,
    run_type: row.run_type || null,
    length: row.length || null,
    comment: row.comment || null,
    features: parseJsonColumn(row.features, []) || [],
    details: parseJsonColumn(row.details, {}) || {},
    area_name: row.area_name || null,
    source_updated_at: row.source_updated_at || null,
    served_lift_keys: parseJsonColumn(row.served_lift_keys, []) || [],
    served_lift_ids: parseJsonColumn(row.served_lift_ids, []) || [],
    source: row.source === 'manual' ? 'manual' : 'reportpal',
  };
}

/** True when a run is served by a lift, by website key or by staff link. */
export function runServesLift(run, { liftId = null, liftKey = null } = {}) {
  if (!run) return false;
  if (liftId && Array.isArray(run.served_lift_ids) && run.served_lift_ids.includes(liftId)) return true;
  if (liftKey && Array.isArray(run.served_lift_keys) && run.served_lift_keys.includes(liftKey)) return true;
  return false;
}

/** Compact run shape for the runs served by one lift. */
export function serializeRunServed(run) {
  return {
    id: run.id,
    name: run.name,
    kind: run.kind || 'trail',
    status: normalizeRunStatus(run.status),
    difficulty: run.difficulty || null,
    difficulty_label: run.difficulty_label || null,
    groomed: run.groomed === null || run.groomed === undefined ? null : Boolean(run.groomed),
  };
}

export function serializeReportLiftRow(row) {
  return {
    id: row.id,
    resort_id: row.resort_id,
    lift_key: row.lift_key,
    lift_id: row.lift_id || null,
    name: row.name,
    lift_type: row.lift_type || 'fixed_grip',
    status: row.status || 'unknown',
    capacity: row.capacity === null || row.capacity === undefined ? null : Number(row.capacity),
    lift_icon: row.lift_icon || null,
    features: parseJsonColumn(row.features, []) || [],
    comment: row.comment || null,
    area_name: row.area_name || null,
    sort_order: Number(row.sort_order) || 0,
    source_updated_at: row.source_updated_at || null,
    details: parseJsonColumn(row.details, {}) || {},
    updated_at: row.updated_at || null,
  };
}

/** Published daily hours for one lift from its resort report details. */
export function serializeLiftSchedule(details = {}) {
  const source = details && typeof details === 'object' ? details : {};
  const opensAt = optionalText(source.open_time);
  const closesAt = optionalText(source.close_time);
  const nightStatus = optionalText(source.night_status);
  if (!opensAt && !closesAt && !nightStatus) return null;
  return { opens_at: opensAt, closes_at: closesAt, night_status: nightStatus };
}

function parseRunList(value) {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return Array.isArray(value) ? value : null;
}

/** Validate a manual run create or edit. Missing fields fall back to the saved run. */
export function validateRunInput(input = {}, { existing = null, lifts = [], resort = null } = {}) {
  const merged = existing ? { ...existing, ...input } : (input || {});
  const name = String(merged.name ?? '').trim();
  if (!name) throw httpError(400, 'Run name is required.');
  if (name.length > 120) throw httpError(400, 'Run name must be 120 characters or fewer.');

  const kind = String(merged.kind || 'trail').trim().toLowerCase();
  if (!RUN_KINDS.includes(kind)) throw httpError(400, `kind must be one of: ${RUN_KINDS.join(', ')}.`);

  const status = normalizeRunStatus(merged.status);
  if (!/^[a-z0-9_]{1,32}$/.test(status)) {
    throw httpError(400, 'status must be a short word such as open or closed.');
  }

  const difficultyProvided = input?.difficulty !== undefined;
  const rawDifficulty = merged.difficulty === null || merged.difficulty === undefined
    ? ''
    : String(merged.difficulty).trim().toLowerCase();
  if (rawDifficulty && !Object.prototype.hasOwnProperty.call(RUN_DIFFICULTY_LABELS, rawDifficulty)) {
    throw httpError(400, `difficulty must be one of: ${Object.keys(RUN_DIFFICULTY_LABELS).join(', ')}, or empty.`);
  }
  const difficulty = rawDifficulty || null;
  let difficultyLabel = null;
  if (difficulty) {
    difficultyLabel = RUN_DIFFICULTY_LABELS[difficulty];
  } else if (input?.difficulty_label !== undefined) {
    difficultyLabel = optionalText(input.difficulty_label);
    if (difficultyLabel && difficultyLabel.length > 60) {
      throw httpError(400, 'difficulty_label must be 60 characters or fewer.');
    }
  } else if (!difficultyProvided && existing) {
    difficultyLabel = existing.difficulty_label || null;
  }

  let groomed = merged.groomed;
  if (groomed === '' || groomed === undefined || groomed === null) groomed = null;
  else if (groomed === true || groomed === 1 || groomed === '1' || groomed === 'true' || groomed === 'yes') groomed = 1;
  else if (groomed === false || groomed === 0 || groomed === '0' || groomed === 'false' || groomed === 'no') groomed = 0;
  else throw httpError(400, 'groomed must be true, false, or empty.');

  // Website runs get their lift links from served_lift_keys on sync. Only
  // staff-added runs use editable served_lift_ids.
  const validLiftIds = new Set((lifts || []).map((lift) => lift.id));
  const isManualRun = !existing || existing.source === 'manual';
  let servedLiftIds = [];
  if (isManualRun && input?.served_lift_ids !== undefined) {
    const raw = input.served_lift_ids === null ? [] : parseRunList(input.served_lift_ids);
    if (!raw) throw httpError(400, 'served_lift_ids must be an array of lift IDs.');
    servedLiftIds = [...new Set(raw.map((id) => String(id || '').trim()).filter(Boolean))];
    for (const liftId of servedLiftIds) {
      if (!validLiftIds.has(liftId)) throw httpError(400, `Lift '${liftId}' is not at this resort.`);
    }
  } else if (isManualRun) {
    servedLiftIds = (parseJsonColumn(existing?.served_lift_ids, []) || []).filter((id) => validLiftIds.has(id));
  }

  const textField = (field, max) => {
    const text = optionalText(merged[field]);
    if (text && text.length > max) throw httpError(400, `${field} must be ${max} characters or fewer.`);
    return text;
  };

  let features = existing ? (parseJsonColumn(existing.features, []) || []) : [];
  if (input?.features !== undefined) features = normalizeFeatures(input.features);
  let details = existing ? (parseJsonColumn(existing.details, {}) || {}) : {};
  if (input?.details !== undefined) {
    if (!input.details || typeof input.details !== 'object' || Array.isArray(input.details)) {
      throw httpError(400, 'details must be a JSON object.');
    }
    details = input.details;
  }

  return {
    name,
    kind,
    status,
    difficulty,
    difficulty_label: difficultyLabel,
    groomed,
    night_status: textField('night_status', 60),
    snow_making: textField('snow_making', 60),
    uphill: textField('uphill', 60),
    run_type: textField('run_type', 60),
    length: textField('length', 60),
    comment: textField('comment', 500),
    features,
    details,
    area_name: textField('area_name', 120) || (existing ? null : (resort?.runs_feed_area || null)),
    sort_order: Number.isFinite(Number(merged.sort_order)) ? Math.round(Number(merged.sort_order)) : 0,
    source_updated_at: existing?.source_updated_at || null,
    served_lift_keys: parseJsonColumn(existing?.served_lift_keys, []) || [],
    served_lift_ids: servedLiftIds,
    source: existing ? (existing.source === 'manual' ? 'manual' : 'reportpal') : 'manual',
  };
}

async function assertUniqueRunName(db, resortId, name, excludeId = null) {
  const rows = await all(db, 'SELECT id, name FROM resort_runs WHERE resort_id = ?', resortId);
  const target = normalizeRunName(name);
  if (!target) return;
  const duplicate = rows.find((row) => row.id !== excludeId && normalizeRunName(row.name) === target);
  if (duplicate) throw httpError(409, `A run named '${duplicate.name}' already exists at this resort.`);
}

/** Add a staff-entered run for one resort. */
export async function createManualRun(db, resortOrId, body, { now = new Date() } = {}) {
  const resort = typeof resortOrId === 'string'
    ? await get(db, 'SELECT * FROM resorts WHERE id = ?', resortOrId)
    : resortOrId;
  if (!resort) throw httpError(404, 'Resort not found.');
  const lifts = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resort.id);
  const data = validateRunInput(body || {}, { lifts, resort });
  await assertUniqueRunName(db, resort.id, data.name);
  const id = uuid();
  const timestamp = nowIso(now);
  const sortRow = await get(db, 'SELECT MAX(sort_order) AS max_order FROM resort_runs WHERE resort_id = ?', resort.id);
  const sortOrder = (Number(sortRow?.max_order) || 0) + 1;
  await run(
    db,
    `INSERT INTO resort_runs
      (id, resort_id, run_key, name, kind, status, difficulty, difficulty_label, groomed,
       night_status, snow_making, uphill, run_type, length, comment, features, details, area_name,
       sort_order, source_updated_at, served_lift_keys, served_lift_ids, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    resort.id,
    `manual-${id}`,
    data.name,
    data.kind,
    data.status,
    data.difficulty,
    data.difficulty_label,
    data.groomed,
    data.night_status,
    data.snow_making,
    data.uphill,
    data.run_type,
    data.length,
    data.comment,
    JSON.stringify(data.features),
    JSON.stringify(data.details),
    data.area_name,
    sortOrder,
    data.source_updated_at,
    JSON.stringify(data.served_lift_keys),
    JSON.stringify(data.served_lift_ids),
    data.source,
    timestamp
  );
  return serializeRunRow(await get(db, 'SELECT * FROM resort_runs WHERE id = ?', id));
}

/** Edit a saved run. Scraped fields are replaced on the next resort sync. */
export async function updateRunRecord(db, runId, body, { now = new Date() } = {}) {
  const existing = await get(db, 'SELECT * FROM resort_runs WHERE id = ?', runId);
  if (!existing) throw httpError(404, 'Run not found.');
  const resort = await get(db, 'SELECT * FROM resorts WHERE id = ?', existing.resort_id);
  if (!resort) throw httpError(404, 'Resort not found.');
  const lifts = await all(db, 'SELECT id FROM lifts WHERE resort_id = ?', resort.id);
  const data = validateRunInput(body || {}, { existing, lifts, resort });
  if (body?.name !== undefined) await assertUniqueRunName(db, resort.id, data.name, existing.id);
  await run(
    db,
    `UPDATE resort_runs
        SET name = ?, kind = ?, status = ?, difficulty = ?, difficulty_label = ?, groomed = ?,
            night_status = ?, snow_making = ?, uphill = ?, run_type = ?, length = ?, comment = ?,
            features = ?, details = ?, area_name = ?, sort_order = ?, source_updated_at = ?,
            served_lift_keys = ?, served_lift_ids = ?, source = ?, updated_at = ?
      WHERE id = ?`,
    data.name,
    data.kind,
    data.status,
    data.difficulty,
    data.difficulty_label,
    data.groomed,
    data.night_status,
    data.snow_making,
    data.uphill,
    data.run_type,
    data.length,
    data.comment,
    JSON.stringify(data.features),
    JSON.stringify(data.details),
    data.area_name,
    data.sort_order,
    data.source_updated_at,
    JSON.stringify(data.served_lift_keys),
    JSON.stringify(data.served_lift_ids),
    data.source,
    nowIso(now),
    existing.id
  );
  return serializeRunRow(await get(db, 'SELECT * FROM resort_runs WHERE id = ?', existing.id));
}

/** Remove a run from a resort. */
export async function deleteRunRecord(db, runId) {
  const existing = await get(db, 'SELECT id FROM resort_runs WHERE id = ?', runId);
  if (!existing) throw httpError(404, 'Run not found.');
  await run(db, 'DELETE FROM resort_runs WHERE id = ?', runId);
  return { ok: true, id: runId };
}

/** Board-ready lift report for one resort. */
export async function getResortLiftsPayload(db, resortOrId) {
  const resort = typeof resortOrId === 'string'
    ? await get(db, 'SELECT * FROM resorts WHERE id = ?', resortOrId)
    : resortOrId;
  if (!resort) return null;
  const rows = await all(
    db,
    'SELECT * FROM resort_lifts WHERE resort_id = ? ORDER BY sort_order ASC, name COLLATE NOCASE ASC',
    resort.id
  );
  const items = rows.map(serializeReportLiftRow);
  return {
    source_name: 'Resort website lift report',
    area: resort.runs_feed_area || null,
    synced_at: resort.runs_synced_at || null,
    summary: {
      total: items.length,
      open: items.filter((item) => item.status === 'open').length,
      closed: items.filter((item) => item.status === 'closed').length,
      magic_carpets: items.filter((item) => item.lift_type === 'magic_carpet').length,
    },
    items,
  };
}

/** Board-ready runs report for one resort. Includes only safe sync status. */
export async function getResortRunsPayload(db, resortOrId, { includeError = false } = {}) {
  const resort = typeof resortOrId === 'string'
    ? await get(db, 'SELECT * FROM resorts WHERE id = ?', resortOrId)
    : resortOrId;
  if (!resort) return null;
  const type = normalizeRunsFeedType(resort.runs_feed_type);
  const configured = type !== 'manual' && Boolean(resort.runs_feed_url);
  const rows = await all(
    db,
    'SELECT * FROM resort_runs WHERE resort_id = ? ORDER BY sort_order ASC, name COLLATE NOCASE ASC',
    resort.id
  );
  const items = rows.map(serializeRunRow);
  const open = items.filter((item) => item.status === 'open').length;
  const closed = items.filter((item) => item.status === 'closed').length;
  const groomed = items.filter((item) => item.groomed === true).length;
  let status = 'not_configured';
  if (configured) {
    if (resort.runs_sync_error) status = resort.runs_synced_at ? 'stale' : 'error';
    else if (!resort.runs_synced_at) status = 'pending';
    else status = 'ok';
  }
  const sourceUpdatedAt = items.find((item) => item.source_updated_at)?.source_updated_at || null;
  return {
    source_type: type,
    source_name: configured ? 'Resort website trail report' : null,
    source_url: configured ? resort.runs_feed_url : null,
    area: resort.runs_feed_area || null,
    status,
    synced_at: resort.runs_synced_at || null,
    source_updated_at: sourceUpdatedAt,
    summary: {
      total: items.length,
      open,
      closed,
      groomed,
    },
    items,
    ...(includeError ? { error: resort.runs_sync_error || null } : {}),
  };
}

/**
 * Fetch the resort trail report and replace that resort's stored runs. On a
 * failure, old runs stay in place and the sync error is saved for admins.
 */
export const LIFT_TERRAIN_ORDER = ['green', 'blue', 'black', 'double_black', 'terrain_park'];

/** Terrain value a run contributes to the lift that serves it. */
export function liftTerrainForRun(run) {
  if (!run) return null;
  if (LIFT_TERRAIN_ORDER.includes(run.difficulty)) return run.difficulty;
  if (run.kind === 'terrain_park' || run.kind === 'pipe') return 'terrain_park';
  return null;
}

/** Lift terrain values present in a set of runs, in board display order. */
export function terrainValuesForRuns(runs) {
  const present = new Set((runs || []).map(liftTerrainForRun).filter(Boolean));
  return LIFT_TERRAIN_ORDER.filter((value) => present.has(value));
}

function uniqueLiftId(baseId, usedIds) {
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  return id;
}

function reportLiftStatus(status) {
  return ['open', 'closed', 'hold', 'wind_hold'].includes(status) ? status : null;
}

function appLiftStatus(status) {
  return reportLiftStatus(status) || 'closed';
}

/**
 * Fetch the resort trail report and replace that resort's stored runs and
 * lifts. New lifts get map zones and starter wait curves so they work in
 * routing and wait timing. On a failure, old data stays in place and the sync
 * error is saved for admins.
 */
export async function syncResortRuns(db, resortOrId, {
  fetchImpl = null,
  now = new Date(),
  allowLocalhost = process.env.NODE_ENV !== 'production',
  lookup = undefined,
  timeoutMs = RUNS_FETCH_TIMEOUT_MS,
} = {}) {
  const resort = typeof resortOrId === 'string'
    ? await get(db, 'SELECT * FROM resorts WHERE id = ?', resortOrId)
    : resortOrId;
  if (!resort) return { ok: false, error: 'Resort not found.' };
  const type = normalizeRunsFeedType(resort.runs_feed_type);
  if (type === 'manual' || !resort.runs_feed_url) {
    return { ok: false, error: 'No runs source is configured for this resort.' };
  }

  let parsedRuns;
  let parsedLifts;
  try {
    if (type !== 'reportpal') throw new Error(`Unsupported runs source '${type}'.`);
    const payload = await fetchReportPalReport(resort.runs_feed_url, {
      fetchImpl,
      allowLocalhost,
      lookup,
      timeoutMs,
    });
    parsedRuns = parseReportPalRuns(payload, { areaName: resort.runs_feed_area || '' });
    parsedLifts = parseReportPalLifts(payload, { areaName: resort.runs_feed_area || '' });
  } catch (error) {
    const errorMessage = error?.message || 'Runs sync failed.';
    await run(db, 'UPDATE resorts SET runs_sync_error = ? WHERE id = ?', errorMessage, resort.id);
    return { ok: false, resort_id: resort.id, error: errorMessage };
  }

  for (const item of parsedRuns.runs) {
    item.served_lift_keys = servedLiftKeysForRun(parsedRuns.area, item.name, parsedLifts.lifts);
  }

  const previousRuns = await all(db, 'SELECT id, run_key, name, source FROM resort_runs WHERE resort_id = ?', resort.id);
  const scrapedRuns = previousRuns.filter((row) => row.source !== 'manual');
  const manualRunsByName = new Map(
    previousRuns.filter((row) => row.source === 'manual').map((row) => [normalizeRunName(row.name), row.id])
  );
  const runIdByKey = new Map(scrapedRuns.map((row) => [row.run_key, row.id]));
  const keepRunKeys = new Set(parsedRuns.runs.map((item) => item.run_key));
  const previousReportLifts = await all(db, 'SELECT id, lift_key FROM resort_lifts WHERE resort_id = ?', resort.id);
  const reportLiftIdByKey = new Map(previousReportLifts.map((row) => [row.lift_key, row.id]));
  const keepLiftKeys = new Set(parsedLifts.lifts.map((item) => item.lift_key));
  const existingLifts = await all(db, 'SELECT * FROM lifts WHERE resort_id = ?', resort.id);
  const usedLiftIds = new Set(existingLifts.map((lift) => lift.id));
  const perimeter = parseJsonColumn(resort.perimeter_polygon, null);
  const timestamp = nowIso(now);
  const createdLiftIds = [];
  const changedOperatingLiftIds = [];

  await transaction(db, async (txDb) => {
    for (const item of parsedRuns.runs) {
      const existingId = runIdByKey.get(item.run_key) || manualRunsByName.get(normalizeRunName(item.name));
      const params = [
        item.name,
        item.kind,
        item.status,
        item.difficulty,
        item.difficulty_label,
        item.groomed === null ? null : (item.groomed ? 1 : 0),
        item.night_status,
        item.snow_making,
        item.uphill,
        item.run_type,
        item.length,
        item.comment,
        JSON.stringify(item.features),
        JSON.stringify(item.details),
        item.area_name,
        item.sort_order,
        item.source_updated_at,
        JSON.stringify(item.served_lift_keys || []),
        timestamp,
      ];
      if (existingId) {
        await run(
          txDb,
          `UPDATE resort_runs
              SET name = ?, kind = ?, status = ?, difficulty = ?, difficulty_label = ?, groomed = ?,
                  night_status = ?, snow_making = ?, uphill = ?, run_type = ?, length = ?, comment = ?,
                  features = ?, details = ?, area_name = ?, sort_order = ?, source_updated_at = ?,
                  served_lift_keys = ?, updated_at = ?,
                  served_lift_ids = CASE WHEN source = 'manual' THEN '[]' ELSE served_lift_ids END,
                  run_key = ?, source = 'reportpal'
            WHERE id = ?`,
          ...params,
          item.run_key,
          existingId
        );
      } else {
        await run(
          txDb,
          `INSERT INTO resort_runs
            (name, kind, status, difficulty, difficulty_label, groomed, night_status, snow_making,
             uphill, run_type, length, comment, features, details, area_name, sort_order,
             source_updated_at, served_lift_keys, updated_at, id, resort_id, run_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...params,
          uuid(),
          resort.id,
          item.run_key
        );
      }
    }
    for (const row of previousRuns) {
      if (row.source === 'manual') continue;
      if (!keepRunKeys.has(row.run_key)) await run(txDb, 'DELETE FROM resort_runs WHERE id = ?', row.id);
    }

    const manualAttachedRuns = await all(
      txDb,
      "SELECT id, name, status, kind, difficulty, served_lift_ids FROM resort_runs WHERE resort_id = ? AND source = 'manual'",
      resort.id
    );

    for (const item of parsedLifts.lifts) {
      const servedRuns = parsedRuns.runs.filter((run) => (run.served_lift_keys || []).includes(item.lift_key));
      const matched = matchExistingLift(existingLifts, item);
      let liftId = matched?.id || null;
      const manualServedRuns = matched
        ? manualAttachedRuns.filter((row) => runServesLift(
          { served_lift_ids: parseJsonColumn(row.served_lift_ids, []) || [] },
          { liftId: matched.id }
        ))
        : [];
      const allServedRuns = [...servedRuns, ...manualServedRuns];
      const terrain = terrainValuesForRuns(allServedRuns);

      const facts = getLiftFacts({ liftKey: item.lift_key, name: item.name });
      if (matched) {
        const nextType = facts?.lift_type || item.lift_type || matched.lift_type;
        const nextActive = allServedRuns.length > 0 ? allServedRuns.filter((run) => run.status === 'open').length : matched.active_runs_count;
        const nextTotal = allServedRuns.length > 0 ? allServedRuns.length : matched.total_runs_count;
        const nextTerrain = terrain.length > 0 ? terrain : (parseJsonColumn(matched.terrain_difficulty, []) || []);
        await run(
          txDb,
          'UPDATE lifts SET lift_type = ?, active_runs_count = ?, total_runs_count = ?, terrain_difficulty = ?, updated_at = ? WHERE id = ?',
          nextType,
          nextActive,
          nextTotal,
          JSON.stringify(nextTerrain),
          timestamp,
          matched.id
        );
        // The resort report is the operator status source. Only mark a change
        // when the published status differs, so unchanged reports do not reset
        // fresh rider evidence or chair motion.
        const reportedStatus = reportLiftStatus(item.status);
        const currentDeclared = matched.declared_status || matched.status;
        if (reportedStatus && reportedStatus !== currentDeclared) {
          await run(
            txDb,
            "UPDATE lifts SET declared_status = ?, declared_at = ?, auto_status_at = NULL, status_reason = 'declared', updated_at = ? WHERE id = ?",
            reportedStatus,
            timestamp,
            timestamp,
            matched.id
          );
          changedOperatingLiftIds.push(matched.id);
        }
      } else {
        const defaults = AUTO_LIFT_DEFAULTS[facts?.lift_type || item.lift_type] || AUTO_LIFT_DEFAULTS.fixed_grip;
        const liftType = facts?.lift_type || item.lift_type;
        const verticalFeet = facts?.vertical_feet ?? defaults.verticalFeet;
        const rideMinutes = facts?.ride_time_minutes ?? defaults.rideMinutes;
        const capacity = facts?.uphill_capacity_per_hour ?? defaults.capacity;
        const snowboardFriendly = facts ? (facts.snowboard_friendly ? 1 : 0) : 1;
        const traverseWarning = facts?.traverse_warning ?? null;
        const status = appLiftStatus(item.status);
        const totalRuns = servedRuns.length > 0 ? servedRuns.length : defaults.runs;
        const activeRuns = servedRuns.length > 0
          ? servedRuns.filter((run) => run.status === 'open').length
          : (status === 'open' ? totalRuns : 0);
        const baseId = slugify(item.name) || slugify(`${resort.id}-${item.name}`);
        const candidateId = uniqueLiftId(baseId, usedLiftIds);
        let zones = getLiftGeofences({ id: candidateId, name: item.name, liftKey: item.lift_key });
        try {
          if (!zones) zones = buildAutoLiftGeofences(perimeter, { index: existingLifts.length + createdLiftIds.length, name: item.name });
        } catch {
          try {
            zones = buildFallbackLiftGeofences(perimeter, { index: existingLifts.length + createdLiftIds.length });
          } catch {
            zones = null;
          }
        }
        if (zones) {
          liftId = candidateId;
          usedLiftIds.add(liftId);
          createdLiftIds.push(liftId);
          await run(
            txDb,
            `INSERT INTO lifts
              (id, resort_id, name, lift_type, status, declared_status, declared_at, status_reason,
               active_runs_count, total_runs_count, terrain_difficulty, snowboard_friendly,
               traverse_warning, vertical_feet, ride_time_minutes, uphill_capacity_per_hour,
               adjacent_overflow_lift_ids, next_lift_mode, queue_mode, queue_entry_geofence,
               chair_load_geofence, top_unload_geofence, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'declared', ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'auto', 'single', ?, ?, ?, ?, ?)`,
            liftId,
            resort.id,
            item.name,
            liftType,
            status,
            status,
            timestamp,
            activeRuns,
            totalRuns,
            JSON.stringify(terrain),
            snowboardFriendly,
            traverseWarning,
            verticalFeet,
            rideMinutes,
            capacity,
            JSON.stringify(zones.queue_entry_geofence),
            JSON.stringify(zones.chair_load_geofence),
            JSON.stringify(zones.top_unload_geofence),
            timestamp,
            timestamp
          );
          const curves = generateDefaultCurves({ uphill_capacity_per_hour: capacity, vertical_feet: verticalFeet });
          await batch(txDb, curves.map((curve) => ({
            sql: 'INSERT INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)',
            params: [uuid(), liftId, curve.day_type, curve.hour_local, curve.baseline_wait_minutes, curve.powder_day_multiplier],
          })));
        }
      }

      const reportLiftId = reportLiftIdByKey.get(item.lift_key) || uuid();
      const liftParams = [
        item.name,
        item.lift_type,
        item.status,
        item.capacity,
        item.lift_icon,
        JSON.stringify(item.features || []),
        item.comment,
        item.area_name,
        item.sort_order,
        item.source_updated_at,
        JSON.stringify(item.details || {}),
        liftId,
        timestamp,
      ];
      if (reportLiftIdByKey.has(item.lift_key)) {
        await run(
          txDb,
          `UPDATE resort_lifts
              SET name = ?, lift_type = ?, status = ?, capacity = ?, lift_icon = ?, features = ?,
                  comment = ?, area_name = ?, sort_order = ?, source_updated_at = ?, details = ?,
                  lift_id = ?, updated_at = ?
            WHERE id = ?`,
          ...liftParams,
          reportLiftId
        );
      } else {
        await run(
          txDb,
          `INSERT INTO resort_lifts
            (name, lift_type, status, capacity, lift_icon, features, comment, area_name,
             sort_order, source_updated_at, details, lift_id, updated_at, id, resort_id, lift_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...liftParams,
          reportLiftId,
          resort.id,
          item.lift_key
        );
      }
    }
    for (const row of previousReportLifts) {
      if (!keepLiftKeys.has(row.lift_key)) await run(txDb, 'DELETE FROM resort_lifts WHERE id = ?', row.id);
    }
    await run(txDb, 'UPDATE resorts SET runs_synced_at = ?, runs_sync_error = NULL WHERE id = ?', timestamp, resort.id);
  });

  let operatingChanged = false;
  for (const liftId of changedOperatingLiftIds) {
    const result = await updateLiftOperatingState(db, liftId, { now });
    if (result?.changed) operatingChanged = true;
  }
  if (createdLiftIds.length > 0 || operatingChanged) {
    await recalculateResortWaitStates(db, resort.id, { now });
  }

  const runs = await getResortRunsPayload(db, resort.id, { includeError: true });
  const reportLifts = await getResortLiftsPayload(db, resort.id);
  return {
    ok: true,
    resort_id: resort.id,
    area: runs.area,
    count: runs.summary.total,
    summary: runs.summary,
    synced_at: runs.synced_at,
    runs,
    report_lifts: reportLifts,
    created_lifts: createdLiftIds.length,
  };
}

export async function syncAllResortRuns(db, {
  fetchImpl = null,
  now = new Date(),
  allowLocalhost = process.env.NODE_ENV !== 'production',
  lookup = undefined,
  timeoutMs = RUNS_FETCH_TIMEOUT_MS,
} = {}) {
  const resorts = await all(
    db,
    "SELECT * FROM resorts WHERE is_active = 1 AND runs_feed_type != 'manual' AND runs_feed_url IS NOT NULL AND runs_feed_url != '' ORDER BY id"
  );
  const results = [];
  for (const resort of resorts) {
    results.push(await syncResortRuns(db, resort, { fetchImpl, now, allowLocalhost, lookup, timeoutMs }));
  }
  return results;
}
