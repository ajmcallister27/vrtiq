// Open runs from a resort website trail report.
// Summit at Snoqualmie's Mountain Report page loads its trail data from the
// public /api/reportpal endpoint. The scraper reads the report page, finds the
// resort code in the page, and stores every run with the fields the resort
// publishes. Scraping runs on the server, so phones make no extra requests.

import { all, get, parseJsonColumn, run, transaction } from './db.js';
import { assertFeedUrlAllowed, validateFeedUrl } from './feed.js';
import { httpError, nowIso, uuid } from './util.js';

export const RUNS_FEED_TYPES = ['manual', 'reportpal'];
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

/** Match "Summit at Snoqualmie-West", "snoqualmie west", and "Summit West". */
export function normalizeAreaKey(value) {
  let text = String(value || '').trim().toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  if (text.startsWith('summit at snoqualmie ')) text = text.slice('summit at snoqualmie '.length);
  if (text.startsWith('snoqualmie ')) text = `summit ${text.slice('snoqualmie '.length)}`;
  if (['west', 'central', 'east'].includes(text)) text = `summit ${text}`;
  return text;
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

/**
 * Parse the ReportPal trail report for one mountain area. Returns every trail,
 * non-designated trail, terrain park, and pipe with all published fields. Extra
 * fields are kept in details so no resort information is dropped.
 */
export function parseReportPalRuns(payload, { areaName } = {}) {
  if (!payload || typeof payload !== 'object') throw new Error('Runs report is not valid JSON.');
  const areas = asArray(payload?.facilities?.areas?.area ?? payload?.facilities?.areas);
  const wanted = normalizeAreaKey(areaName);
  if (!wanted) throw new Error('Runs area name is required.');
  const area = areas.find((item) => normalizeAreaKey(item?.name) === wanted);
  if (!area) {
    const available = areas.map((item) => item?.name).filter(Boolean).join(', ');
    throw new Error(`Runs area '${areaName}' was not found on the resort trail report.${available ? ` Available areas: ${available}.` : ''}`);
  }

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

  let parsed;
  try {
    if (type !== 'reportpal') throw new Error(`Unsupported runs source '${type}'.`);
    const payload = await fetchReportPalReport(resort.runs_feed_url, {
      fetchImpl,
      allowLocalhost,
      lookup,
      timeoutMs,
    });
    parsed = parseReportPalRuns(payload, { areaName: resort.runs_feed_area || '' });
  } catch (error) {
    const errorMessage = error?.message || 'Runs sync failed.';
    await run(db, 'UPDATE resorts SET runs_sync_error = ? WHERE id = ?', errorMessage, resort.id);
    return { ok: false, resort_id: resort.id, error: errorMessage };
  }

  const previous = await all(db, 'SELECT id, run_key FROM resort_runs WHERE resort_id = ?', resort.id);
  const idByKey = new Map(previous.map((row) => [row.run_key, row.id]));
  const keepKeys = new Set(parsed.runs.map((item) => item.run_key));
  const timestamp = nowIso(now);
  await transaction(db, async (txDb) => {
    for (const item of parsed.runs) {
      const existingId = idByKey.get(item.run_key);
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
        timestamp,
      ];
      if (existingId) {
        await run(
          txDb,
          `UPDATE resort_runs
              SET name = ?, kind = ?, status = ?, difficulty = ?, difficulty_label = ?, groomed = ?,
                  night_status = ?, snow_making = ?, uphill = ?, run_type = ?, length = ?, comment = ?,
                  features = ?, details = ?, area_name = ?, sort_order = ?, source_updated_at = ?, updated_at = ?
            WHERE id = ?`,
          ...params,
          existingId
        );
      } else {
        await run(
          txDb,
          `INSERT INTO resort_runs
            (name, kind, status, difficulty, difficulty_label, groomed, night_status, snow_making,
             uphill, run_type, length, comment, features, details, area_name, sort_order,
             source_updated_at, updated_at, id, resort_id, run_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...params,
          uuid(),
          resort.id,
          item.run_key
        );
      }
    }
    for (const row of previous) {
      if (!keepKeys.has(row.run_key)) await run(txDb, 'DELETE FROM resort_runs WHERE id = ?', row.id);
    }
    await run(txDb, 'UPDATE resorts SET runs_synced_at = ?, runs_sync_error = NULL WHERE id = ?', timestamp, resort.id);
  });

  const runs = await getResortRunsPayload(db, resort.id, { includeError: true });
  return {
    ok: true,
    resort_id: resort.id,
    area: runs.area,
    count: runs.summary.total,
    summary: runs.summary,
    synced_at: runs.synced_at,
    runs,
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
