// Social post scheduling data: admin CRUD, first-run seeding from the
// marketing templates, due-post selection, and publish result tracking.

import crypto from 'node:crypto';
import { all, get, run } from './db.js';
import { httpError, nowIso, uuid } from './util.js';
import { loadSocialDefaults } from './socialDefaults.js';
import { normalizeReelScript } from './reelPlan.js';
import { deleteReelMedia } from './socialMedia.js';

export const POST_PLATFORMS = ['facebook', 'instagram'];
export const MAX_CAPTION_CHARS = 2000;
export const MAX_ATTEMPTS = 3;
export const RETRY_DELAY_MINUTES = 10;
export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;

const RESORT_IDS = ['alpental', 'snoqualmie-west', 'both'];
const REEL_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv'];
const RESULT_STATUSES = ['published', 'failed', 'dry-run', 'skipped'];

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function defaultPlatforms() {
  return { facebook: true, instagram: true };
}

export function parsePlatforms(raw) {
  const parsed = parseJson(raw, null);
  if (!parsed || typeof parsed !== 'object') return defaultPlatforms();
  return {
    facebook: parsed.facebook !== false,
    instagram: parsed.instagram !== false,
  };
}

function normalizePlatformsInput(input) {
  if (input === undefined || input === null) return defaultPlatforms();
  const source = Array.isArray(input)
    ? Object.fromEntries(POST_PLATFORMS.map((platform) => [platform, input.includes(platform)]))
    : input;
  const platforms = {
    facebook: source.facebook === true || source.facebook === 1 || source.facebook === 'true',
    instagram: source.instagram === true || source.instagram === 1 || source.instagram === 'true',
  };
  if (!platforms.facebook && !platforms.instagram) {
    throw httpError(400, 'Pick at least one platform: Facebook, Instagram, or both.');
  }
  return platforms;
}

function normalizeCaption(value) {
  const caption = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (!caption) throw httpError(400, 'Add a caption for the post.');
  if (caption.length > MAX_CAPTION_CHARS) {
    throw httpError(400, `Captions can be up to ${MAX_CAPTION_CHARS} characters. Shorten this one by ${caption.length - MAX_CAPTION_CHARS}.`);
  }
  return caption;
}

function normalizeScheduledAt(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw httpError(400, 'The schedule time is not a valid date.');
  return parsed.toISOString();
}

function normalizeResortId(value, fallback = 'both') {
  return RESORT_IDS.includes(value) ? value : fallback;
}

function boolInt(value, fallback = 1) {
  if (value === undefined || value === null) return fallback ? 1 : 0;
  return value === true || value === 1 || value === 'true' || value === '1' ? 1 : 0;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(date));
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function slotFor(dateString, scheduleTimeUtc) {
  const time = /^\d{2}:\d{2}$/.test(String(scheduleTimeUtc || '')) ? scheduleTimeUtc : '15:10';
  return `${dateString}T${time}:00.000Z`;
}

export function serializeReel(reel, { mediaBase } = {}) {
  if (!reel) return null;
  const ready = reel.status === 'ready';
  return {
    id: reel.id,
    post_id: reel.post_id,
    status: reel.status,
    progress: reel.progress || null,
    error: reel.error || null,
    script: parseJson(reel.script, {}),
    source_filename: reel.source_filename || null,
    source_bytes: reel.source_bytes ?? null,
    source_seconds: reel.source_seconds ?? null,
    output_seconds: reel.output_seconds ?? null,
    width: reel.width ?? null,
    height: reel.height ?? null,
    video_bytes: reel.video_bytes ?? null,
    cover_bytes: reel.cover_bytes ?? null,
    video_url: ready && mediaBase ? `${mediaBase}/${reel.public_token}/reel.mp4` : null,
    cover_url: ready && mediaBase ? `${mediaBase}/${reel.public_token}/cover.jpg` : null,
    created_at: reel.created_at,
    updated_at: reel.updated_at,
  };
}

export function serializePost(row, { reel = null, defaults = loadSocialDefaults(), mediaBase = null } = {}) {
  const image = row.image || null;
  const serializedReel = reel ? serializeReel(reel, { mediaBase }) : null;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    template_id: row.template_id || null,
    title: row.title || '',
    resort_id: row.resort_id || 'both',
    image,
    image_url: image ? `${defaults.siteUrl}/social/${image}` : null,
    caption: row.caption || '',
    platforms: parsePlatforms(row.platforms),
    add_live_line: Boolean(row.add_live_line),
    scheduled_at: row.scheduled_at || null,
    timezone: row.timezone || defaults.timezone,
    reel_id: row.reel_id || null,
    reel: serializedReel,
    // Top-level media URLs let the publishing runner fetch a ready reel.
    video_url: serializedReel?.video_url || null,
    cover_url: serializedReel?.cover_url || null,
    results: parseJson(row.results, {}),
    attempts: Number(row.attempts) || 0,
    last_error: row.last_error || null,
    published_at: row.published_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function loadReelMap(db, rows) {
  const reelIds = [...new Set(rows.map((row) => row.reel_id).filter(Boolean))];
  if (reelIds.length === 0) return new Map();
  const reels = await all(db, 'SELECT * FROM social_reels');
  return new Map(reels.filter((reel) => reelIds.includes(reel.id)).map((reel) => [reel.id, reel]));
}

export function serializeDefaults(defaults = loadSocialDefaults()) {
  return {
    timezone: defaults.timezone,
    siteUrl: defaults.siteUrl,
    scheduleTimeUtc: defaults.scheduleTimeUtc,
    maxReelSeconds: defaults.maxReelSeconds,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    styles: defaults.styles,
    templates: defaults.templates.map((post) => ({
      id: post.id,
      resortId: post.resortId || 'both',
      tone: post.tone || null,
      image: post.image,
      imageAlt: post.imageAlt || '',
      kicker: post.kicker || '',
      headline: post.headline || '',
      subline: post.subline || '',
      tip: post.tip || '',
      caption: post.caption || '',
    })),
    reelScripts: defaults.reelScripts,
  };
}

/**
 * Add the 14-post template cycle to an empty schedule once. The start date is
 * the configured start date (or today), whichever is later. Existing posts are
 * never touched.
 */
export async function ensureSocialSeeded(db, { now = new Date(), force = false } = {}) {
  if (!force) {
    const meta = await get(db, 'SELECT value FROM social_meta WHERE key = ?', 'seeded_v1');
    if (meta) return 0;
  }
  const defaults = loadSocialDefaults();
  if (defaults.templates.length === 0) return 0;

  const claim = await run(db, 'INSERT OR IGNORE INTO social_meta (key, value) VALUES (?, ?)', 'seeded_v1', nowIso(now));
  if (!force && Number(claim?.changes || 0) === 0) return 0;

  try {
    const existing = await get(db, 'SELECT COUNT(*) AS count FROM social_posts');
    if (Number(existing?.count) > 0) return 0;

    const today = dateInZone(now, defaults.timezone);
    let baseDate = defaults.startDate && defaults.startDate > today ? defaults.startDate : today;
    if (baseDate === today && new Date(slotFor(today, defaults.scheduleTimeUtc)).getTime() <= now.getTime()) {
      baseDate = addDays(today, 1);
    }

    const timestamp = nowIso(now);
    for (let index = 0; index < defaults.templates.length; index += 1) {
      const template = defaults.templates[index];
      const date = addDays(baseDate, index);
      const scheduledAt = slotFor(date, defaults.scheduleTimeUtc);
      await run(
        db,
        `INSERT INTO social_posts
          (id, kind, status, template_id, title, resort_id, image, caption, platforms, add_live_line, scheduled_at, timezone, results, attempts, created_at, updated_at)
         VALUES (?, 'image', 'scheduled', ?, ?, ?, ?, ?, ?, 1, ?, ?, '{}', 0, ?, ?)`,
        uuid(),
        template.id,
        template.headline || template.kicker || template.id,
        normalizeResortId(template.resortId),
        template.image || null,
        template.caption || '',
        JSON.stringify(defaultPlatforms()),
        scheduledAt,
        defaults.timezone,
        timestamp,
        timestamp
      );
    }
    return defaults.templates.length;
  } catch (error) {
    await run(db, 'DELETE FROM social_meta WHERE key = ?', 'seeded_v1').catch(() => {});
    throw error;
  }
}

function context(req, defaults = loadSocialDefaults()) {
  const host = req.get('host') || 'localhost';
  const mediaBase = `${req.protocol}://${host}/api/v1/social/media`;
  return { defaults, mediaBase };
}

export async function listSocialPosts(db, req) {
  await ensureSocialSeeded(db);
  const ctx = context(req);
  const rows = await all(db, 'SELECT * FROM social_posts ORDER BY COALESCE(scheduled_at, created_at) ASC');
  const reelMap = await loadReelMap(db, rows);
  const posts = rows.map((row) => serializePost(row, {
    reel: row.reel_id ? reelMap.get(row.reel_id) || null : null,
    ...ctx,
  }));
  return {
    now: nowIso(),
    posts,
    defaults: serializeDefaults(ctx.defaults),
  };
}

export async function getSocialPostRow(db, id) {
  const row = await get(db, 'SELECT * FROM social_posts WHERE id = ?', id);
  if (!row) throw httpError(404, 'Social post not found.');
  return row;
}

export async function getPostWithReel(db, id) {
  const row = await getSocialPostRow(db, id);
  const reel = row.reel_id ? await get(db, 'SELECT * FROM social_reels WHERE id = ?', row.reel_id) : null;
  return { row, reel: reel || null };
}

export async function getReelRow(db, id) {
  const row = await get(db, 'SELECT * FROM social_reels WHERE id = ?', id);
  if (!row) throw httpError(404, 'Reel not found.');
  return row;
}

function hasPublishedResult(results) {
  return POST_PLATFORMS.some((platform) => results?.[platform]?.status === 'published');
}

export async function createImagePost(db, input = {}, { actorId = null, now = new Date() } = {}) {
  const defaults = loadSocialDefaults();
  const template = defaults.templates.find((item) => item.id === String(input.template_id || ''));
  if (!template) throw httpError(400, 'Pick a post template.');
  const caption = normalizeCaption(input.caption ?? template.caption);
  const scheduledAt = normalizeScheduledAt(input.scheduled_at);
  const platforms = normalizePlatformsInput(input.platforms);
  const timestamp = nowIso(now);
  const id = uuid();
  await run(
    db,
    `INSERT INTO social_posts
      (id, kind, status, template_id, title, resort_id, image, caption, platforms, add_live_line, scheduled_at, timezone, results, attempts, created_at, updated_at, created_by)
     VALUES (?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0, ?, ?, ?)`,
    id,
    scheduledAt ? 'scheduled' : 'draft',
    template.id,
    template.headline || template.kicker || template.id,
    normalizeResortId(template.resortId),
    template.image || null,
    caption,
    JSON.stringify(platforms),
    boolInt(input.add_live_line, 1),
    scheduledAt,
    defaults.timezone,
    timestamp,
    timestamp,
    actorId
  );
  const row = await getSocialPostRow(db, id);
  return serializePost(row, context({ protocol: 'https', get: () => 'vrtiq.onrender.com' }));
}

export async function updateSocialPost(db, id, input = {}, { now = new Date() } = {}) {
  const { row, reel } = await getPostWithReel(db, id);
  if (row.status === 'published') throw httpError(400, 'Published posts cannot be edited.');
  const results = parseJson(row.results, {});
  if (hasPublishedResult(results)) {
    throw httpError(400, 'This post is partly published. Retry the failed platform instead of editing it.');
  }

  const next = {
    caption: input.caption !== undefined ? normalizeCaption(input.caption) : row.caption,
    platforms: input.platforms !== undefined ? normalizePlatformsInput(input.platforms) : parsePlatforms(row.platforms),
    add_live_line: input.add_live_line !== undefined ? boolInt(input.add_live_line, 1) : row.add_live_line,
    scheduled_at: input.scheduled_at !== undefined ? normalizeScheduledAt(input.scheduled_at) : row.scheduled_at,
    results,
    attempts: Number(row.attempts) || 0,
    last_error: row.last_error || null,
  };

  // Editing clears a failed publish so the next run tries again with new copy.
  if (input.caption !== undefined || input.scheduled_at !== undefined) {
    for (const platform of POST_PLATFORMS) {
      if (results[platform]?.status === 'failed') delete results[platform];
    }
    next.attempts = 0;
    next.last_error = null;
  }

  let status = row.status;
  if (row.kind === 'reel') {
    const reelStatus = reel?.status || 'awaiting_upload';
    if (reelStatus === 'failed') status = 'failed';
    else if (reelStatus !== 'ready') status = 'processing';
    else if (input.status === 'draft' && !next.scheduled_at) status = 'draft';
    else status = next.scheduled_at ? 'scheduled' : 'draft';
  } else {
    status = next.scheduled_at ? 'scheduled' : 'draft';
  }

  const timestamp = nowIso(now);
  await run(
    db,
    `UPDATE social_posts
        SET caption = ?, platforms = ?, add_live_line = ?, scheduled_at = ?, results = ?, attempts = ?, last_error = ?, status = ?, updated_at = ?
      WHERE id = ?`,
    next.caption,
    JSON.stringify(next.platforms),
    next.add_live_line,
    next.scheduled_at,
    JSON.stringify(next.results),
    next.attempts,
    next.last_error,
    status,
    timestamp,
    id
  );
  return { row: await getSocialPostRow(db, id), reel };
}

export async function deleteSocialPost(db, id) {
  const { row, reel } = await getPostWithReel(db, id);
  const results = parseJson(row.results, {});
  if (row.status === 'published' || hasPublishedResult(results)) {
    throw httpError(400, 'Published posts are kept in the history.');
  }
  if (reel) {
    await deleteReelMedia(db, reel.id);
    await run(db, 'DELETE FROM social_reels WHERE id = ?', reel.id);
  }
  await run(db, 'DELETE FROM social_posts WHERE id = ?', id);
  return { ok: true, id };
}

function clearFailedResults(results) {
  const next = { ...results };
  for (const platform of POST_PLATFORMS) {
    if (next[platform]?.status === 'failed') delete next[platform];
  }
  return next;
}

export async function publishSocialPostNow(db, id, { now = new Date() } = {}) {
  const { row, reel } = await getPostWithReel(db, id);
  if (row.status === 'published') throw httpError(400, 'This post is already published.');
  if (row.kind === 'reel' && (!reel || reel.status !== 'ready')) {
    throw httpError(400, reel?.status === 'failed'
      ? 'The reel editor failed. Upload the video again before publishing.'
      : 'The reel is still editing. Try again when it is ready.');
  }
  const results = clearFailedResults(parseJson(row.results, {}));
  const timestamp = nowIso(now);
  await run(
    db,
    `UPDATE social_posts
        SET status = 'scheduled', scheduled_at = ?, results = ?, attempts = 0, last_error = NULL, updated_at = ?
      WHERE id = ?`,
    timestamp,
    JSON.stringify(results),
    timestamp,
    id
  );
}

export async function retrySocialPost(db, id, { now = new Date() } = {}) {
  const { row, reel } = await getPostWithReel(db, id);
  if (row.status === 'published') throw httpError(400, 'This post is already published.');
  if (row.kind === 'reel' && (!reel || reel.status !== 'ready')) {
    throw httpError(400, 'The reel must finish editing before it can be scheduled.');
  }
  const results = clearFailedResults(parseJson(row.results, {}));
  const timestamp = nowIso(now);
  await run(
    db,
    `UPDATE social_posts
        SET status = 'scheduled', scheduled_at = ?, results = ?, attempts = 0, last_error = NULL, updated_at = ?
      WHERE id = ?`,
    timestamp,
    JSON.stringify(results),
    timestamp,
    id
  );
}

export async function createReelPost(db, input = {}, { actorId = null, now = new Date() } = {}) {
  const defaults = loadSocialDefaults();
  const script = normalizeReelScript(input.script || {}, defaults.styles);
  const defaultScript = defaults.reelScripts.find((item) => item.id === input.script_id) || null;
  const caption = normalizeCaption(input.caption ?? defaultScript?.caption ?? script.lines.join(' '));
  const scheduledAt = normalizeScheduledAt(input.scheduled_at);
  const platforms = normalizePlatformsInput(input.platforms);
  const resortId = normalizeResortId(input.resort_id, script.resortId);
  const timestamp = nowIso(now);
  const reelId = uuid();
  const postId = uuid();
  const publicToken = crypto.randomBytes(18).toString('hex');

  await run(
    db,
    `INSERT INTO social_reels (id, post_id, public_token, status, progress, script, created_at, updated_at)
     VALUES (?, ?, ?, 'awaiting_upload', 'Waiting for your video upload.', ?, ?, ?)`,
    reelId,
    postId,
    publicToken,
    JSON.stringify({ title: script.title, lines: script.lines, cta: script.cta, style: script.style, hookSeconds: script.hookSeconds }),
    timestamp,
    timestamp
  );
  await run(
    db,
    `INSERT INTO social_posts
      (id, kind, status, template_id, title, resort_id, image, caption, platforms, add_live_line, scheduled_at, timezone, reel_id, results, attempts, created_at, updated_at, created_by)
     VALUES (?, 'reel', 'processing', NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, '{}', 0, ?, ?, ?)`,
    postId,
    script.title,
    resortId,
    caption,
    JSON.stringify(platforms),
    boolInt(input.add_live_line, 1),
    scheduledAt,
    defaults.timezone,
    reelId,
    timestamp,
    timestamp,
    actorId
  );
  const row = await getSocialPostRow(db, postId);
  const reel = await getReelRow(db, reelId);
  return { post: row, reel };
}

export function parseResultsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'results must be an object keyed by platform.');
  }
  const clean = {};
  for (const platform of POST_PLATFORMS) {
    const item = input[platform];
    if (item === undefined || item === null) continue;
    if (typeof item !== 'object' || Array.isArray(item)) throw httpError(400, `results.${platform} must be an object.`);
    const status = String(item.status || '');
    if (!RESULT_STATUSES.includes(status)) throw httpError(400, `results.${platform}.status must be published, failed, dry-run, or skipped.`);
    clean[platform] = {
      status,
      id: item.id ? String(item.id).slice(0, 200) : null,
      permalink: item.permalink ? String(item.permalink).slice(0, 500) : null,
      error: item.error ? String(item.error).slice(0, 500) : null,
      reason: item.reason ? String(item.reason).slice(0, 300) : null,
      at: nowIso(),
    };
  }
  if (Object.keys(clean).length === 0) throw httpError(400, 'results must include at least one platform.');
  return clean;
}

/** Merge a publishing run into a post, mark it published, or schedule a retry. */
export async function recordSocialPostResults(db, id, rawResults, { now = new Date() } = {}) {
  const row = await getSocialPostRow(db, id);
  if (row.status === 'published') return serializePost(row, context({ protocol: 'https', get: () => 'vrtiq.onrender.com' }));
  const incoming = parseResultsInput(rawResults);
  const results = { ...parseJson(row.results, {}) };
  for (const [platform, result] of Object.entries(incoming)) {
    if (result.status === 'dry-run' || result.status === 'skipped') continue;
    results[platform] = result;
  }
  const enabled = POST_PLATFORMS.filter((platform) => parsePlatforms(row.platforms)[platform]);
  const publishedAll = enabled.length > 0 && enabled.every((platform) => results[platform]?.status === 'published');
  const failed = enabled.filter((platform) => results[platform]?.status === 'failed');
  const timestamp = nowIso(now);
  let status = 'scheduled';
  let scheduledAt = row.scheduled_at;
  let attempts = Number(row.attempts) || 0;
  let lastError = null;
  let publishedAt = row.published_at;

  if (publishedAll) {
    status = 'published';
    publishedAt = timestamp;
    lastError = null;
  } else if (failed.length > 0) {
    attempts += 1;
    lastError = failed
      .map((platform) => `${platform}: ${results[platform]?.error || 'publish failed'}`)
      .join(' · ')
      .slice(0, 500);
    if (attempts >= MAX_ATTEMPTS) {
      status = 'failed';
    } else {
      status = 'scheduled';
      scheduledAt = new Date(now.getTime() + RETRY_DELAY_MINUTES * 60_000).toISOString();
    }
  }

  await run(
    db,
    `UPDATE social_posts
        SET status = ?, results = ?, attempts = ?, last_error = ?, scheduled_at = ?, published_at = ?, updated_at = ?
      WHERE id = ?`,
    status,
    JSON.stringify(results),
    attempts,
    lastError,
    scheduledAt,
    publishedAt,
    timestamp,
    id
  );
  const updated = await getSocialPostRow(db, id);
  return serializePost(updated, context({ protocol: 'https', get: () => 'vrtiq.onrender.com' }));
}

/** Posts whose scheduled time has passed and that are ready to publish. */
export async function getDueSocialPosts(db, { req, now = new Date(), limit = 10 } = {}) {
  await ensureSocialSeeded(db, { now });
  const ctx = context(req);
  const rows = await all(
    db,
    `SELECT * FROM social_posts
      WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?
      ORDER BY scheduled_at ASC LIMIT ?`,
    nowIso(now),
    limit
  );
  const reelMap = await loadReelMap(db, rows);
  const due = [];
  for (const row of rows) {
    const reel = row.reel_id ? reelMap.get(row.reel_id) || null : null;
    if (row.kind === 'reel' && (!reel || reel.status !== 'ready')) continue;
    due.push(serializePost(row, { reel, ...ctx }));
  }
  return due;
}

export { REEL_EXTENSIONS };
