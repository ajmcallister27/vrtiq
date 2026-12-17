// Fetch lift status feeds when a mountain provides a mapping.

import dns from 'node:dns/promises';
import net from 'node:net';
import { normalizeStatus } from './util.js';

export function getByPath(object, path) {
  if (!path) return object;
  const segments = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let current = object;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

export function isPrivateAddress(address) {
  let value = String(address || '').trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7);
    if (net.isIP(mapped) === 4) {
      value = mapped;
    } else {
      // URL parsing normalizes IPv4-mapped IPv6 to hex, e.g. ::ffff:7f00:1.
      const hexGroups = mapped.split(':');
      if (hexGroups.length === 2 && hexGroups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
        const high = parseInt(hexGroups[0], 16);
        const low = parseInt(hexGroups[1], 16);
        value = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
      }
    }
  }
  const version = net.isIP(value);
  if (version === 4) {
    const parts = value.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    const [a, b] = parts;
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 192 && b === 0 && parts[2] === 0)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (version === 6) {
    const compact = value.replace(/%.*$/, '');
    return compact === '::' || compact === '::1'
      || /^f[cd]/.test(compact)
      || /^fe[89ab]/.test(compact)
      || /^ff/.test(compact)
      || compact === '0:0:0:0:0:ffff:7f00:1';
  }
  return false;
}

function normalizeHost(hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function isBlockedHostname(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (net.isIP(host)) return isPrivateAddress(host);
  return host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal');
}

export function validateFeedUrl(rawUrl, { allowLocalhost = process.env.NODE_ENV !== 'production' } = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw Object.assign(new Error('Status feed URL is required.'), { statusCode: 400 });
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Status feed URL is not a valid URL.'), { statusCode: 400 });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw Object.assign(new Error('Status feed URL must use http or https.'), { statusCode: 400 });
  }
  if (url.username || url.password) {
    throw Object.assign(new Error('Status feed URL must not include embedded credentials.'), { statusCode: 400 });
  }
  if (!allowLocalhost) {
    if (isBlockedHostname(url.hostname)) {
      throw Object.assign(new Error('Status feed URL cannot target a private or loopback host in production.'), { statusCode: 400 });
    }
  }
  return url;
}

/**
 * Resolve the hostname and reject any private, loopback, link-local, or
 * otherwise non-public target. Call this before every request and redirect.
 */
export async function assertFeedUrlAllowed(url, { allowLocalhost = process.env.NODE_ENV !== 'production', lookup = dns.lookup } = {}) {
  const parsed = validateFeedUrl(typeof url === 'string' ? url : url.toString(), { allowLocalhost });
  if (allowLocalhost) return parsed;
  const host = normalizeHost(parsed.hostname);
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      throw Object.assign(new Error('Status feed URL cannot target a private or loopback host in production.'), { statusCode: 400 });
    }
    return parsed;
  }
  let records;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw Object.assign(new Error('Status feed host could not be resolved.'), { statusCode: 400 });
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw Object.assign(new Error('Status feed host could not be resolved.'), { statusCode: 400 });
  }
  for (const record of records) {
    if (isPrivateAddress(record.address)) {
      throw Object.assign(new Error('Status feed host resolves to a private or loopback address.'), { statusCode: 400 });
    }
  }
  return parsed;
}

export function parseJsonFeed(payload, lifts, mapping = {}) {
  const updates = [];
  const arrayPath = mapping?.array_path;
  const idPath = mapping?.id_path || 'id';
  const namePath = mapping?.name_path || 'name';
  const statusPath = mapping?.status_path || 'status';

  let entries = null;
  if (arrayPath) {
    const found = getByPath(payload, arrayPath);
    if (Array.isArray(found)) entries = found;
  } else if (Array.isArray(payload)) {
    entries = payload;
  } else if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.lifts)) entries = payload.lifts;
    else entries = payload;
  }

  if (!entries) return updates;

  const matchLift = (candidateId, candidateName) => lifts.find((lift) =>
    (candidateId && (lift.id === String(candidateId) || lift.name === String(candidateId)))
    || (candidateName && (lift.name === String(candidateName) || lift.id === String(candidateName)))
  );

  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const candidateId = getByPath(entry, idPath);
      const candidateName = getByPath(entry, namePath);
      const rawStatus = getByPath(entry, statusPath);
      const status = normalizeStatus(rawStatus);
      const lift = matchLift(candidateId, candidateName);
      if (lift && status) updates.push({ lift_id: lift.id, lift_name: lift.name, status, raw_status: String(rawStatus) });
    }
  } else if (typeof entries === 'object') {
    for (const lift of lifts) {
      if (!(lift.id in entries) && !(lift.name in entries)) continue;
      const value = lift.id in entries ? entries[lift.id] : entries[lift.name];
      const rawStatus = typeof value === 'string' ? value : getByPath(value, statusPath);
      const status = normalizeStatus(rawStatus);
      if (status) updates.push({ lift_id: lift.id, lift_name: lift.name, status, raw_status: String(rawStatus) });
    }
  }
  return updates;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseHtmlFeed(html, lifts) {
  const updates = [];
  const text = String(html || '');
  for (const lift of lifts) {
    const idPattern = escapeRegExp(lift.id);
    const namePattern = escapeRegExp(lift.name);
    const attrIdFirst = new RegExp(`data-lift-id=["']${idPattern}["'][^>]*data-status=["']([^"']+)["']`, 'i').exec(text);
    const attrStatusFirst = new RegExp(`data-status=["']([^"']+)["'][^>]*data-lift-id=["']${idPattern}["']`, 'i').exec(text);
    const textPattern = new RegExp(`(?:${namePattern}|${idPattern})[^<\\n]{0,60}?[:\\-–—]\\s*(open|closed|hold|wind[\\s_-]*hold)`, 'i').exec(text);
    const rawStatus = attrIdFirst?.[1] || attrStatusFirst?.[1] || textPattern?.[1] || null;
    const status = normalizeStatus(rawStatus);
    if (status) updates.push({ lift_id: lift.id, lift_name: lift.name, status, raw_status: String(rawStatus) });
  }
  return updates;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

export async function fetchAndParseStatusFeed(resort, lifts, { allowLocalhost = process.env.NODE_ENV !== 'production', lookup = dns.lookup, fetchImpl = fetch } = {}) {
  if (!resort.status_feed_url || resort.status_feed_type === 'manual') {
    return { ok: false, error: 'No automated status feed is configured for this resort.' };
  }
  let url;
  try {
    url = validateFeedUrl(resort.status_feed_url, { allowLocalhost });
  } catch (error) {
    return { ok: false, error: error.message };
  }

  let response = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      url = await assertFeedUrlAllowed(url, { allowLocalhost, lookup });
    } catch (error) {
      return { ok: false, error: error.message };
    }
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: resort.status_feed_type === 'json_endpoint' ? 'application/json' : 'text/html, text/plain' },
        signal: AbortSignal.timeout(6000),
        redirect: 'manual',
      });
    } catch (error) {
      return { ok: false, error: `Feed request failed: ${error.message}` };
    }
    if (!REDIRECT_STATUSES.has(response.status)) break;
    const location = response.headers.get('location');
    if (!location) return { ok: false, error: 'Feed redirected without a Location header.' };
    if (hop === MAX_REDIRECTS) return { ok: false, error: 'Feed redirected too many times.' };
    try {
      url = validateFeedUrl(new URL(location, url).toString(), { allowLocalhost });
    } catch (error) {
      return { ok: false, error: `Feed redirect blocked: ${error.message}` };
    }
  }

  if (!response.ok) {
    return { ok: false, error: `Feed responded with HTTP ${response.status}.` };
  }

  const body = await response.text();
  let updates = [];
  try {
    if (resort.status_feed_type === 'json_endpoint') {
      const payload = JSON.parse(body);
      updates = parseJsonFeed(payload, lifts, resort.status_feed_mapping || {});
    } else if (resort.status_feed_type === 'html_scraper') {
      updates = parseHtmlFeed(body, lifts);
    } else {
      return { ok: false, error: `Unsupported feed type '${resort.status_feed_type}'.` };
    }
  } catch (error) {
    return { ok: false, error: `Could not parse feed response: ${error.message}` };
  }

  return {
    ok: true,
    feed_type: resort.status_feed_type,
    feed_url: resort.status_feed_url,
    fetched_at: new Date().toISOString(),
    updates,
    summary: updates.length > 0
      ? `Found ${updates.length} lift status${updates.length === 1 ? '' : 'es'}.`
      : 'Feed responded, but no lift statuses matched this resort.',
  };
}
