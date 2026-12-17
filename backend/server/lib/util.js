// Small shared helpers: IDs, timestamps, clamping, and local time parts.

import crypto from 'node:crypto';

export function uuid() {
  return crypto.randomUUID();
}

export function nowIso(date = new Date()) {
  return new Date(date).toISOString();
}

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

export function toFiniteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function addMinutesIso(baseIso, minutes) {
  return new Date(new Date(baseIso).getTime() + minutes * 60_000).toISOString();
}

const HOLIDAY_MONTH_DAYS = new Set([
  '01-01', // New Year's Day
  '07-04', // Independence Day
  '11-26', // Thanksgiving (fixed demo window)
  '11-27', // Day after Thanksgiving
  '12-24',
  '12-25',
  '12-31',
]);

export function getLocalParts(timezone, date = new Date()) {
  const tz = timezone || 'America/Los_Angeles';
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    }).formatToParts(new Date(date));
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    }).formatToParts(new Date(date));
  }
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hourRaw = Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: hourRaw === 24 ? 0 : hourRaw,
    weekday: weekdayMap[map.weekday] ?? 1,
    dateString: `${map.year}-${map.month}-${map.day}`,
    monthDay: `${map.month}-${map.day}`,
  };
}

export function getDayType(localParts) {
  if (HOLIDAY_MONTH_DAYS.has(localParts.monthDay)) return 'holiday';
  if (localParts.weekday === 0 || localParts.weekday === 6) return 'weekend';
  return 'weekday';
}

export function isHourInWindow(hour, start, end) {
  const h = Number(hour);
  const s = Number(start);
  const e = Number(end);
  if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(e)) return false;
  if (s <= e) return h >= s && h <= e;
  // Overnight window, for example 22..2.
  return h >= s || h <= e;
}

export function normalizeStatus(raw) {
  const value = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['open', 'operating', 'running', 'yes', 'true'].includes(value)) return 'open';
  if (['hold', 'held', 'paused', 'maintenance_hold'].includes(value)) return 'hold';
  if (['wind_hold', 'windhold', 'wind', 'wind_closed'].includes(value)) return 'wind_hold';
  if (['closed', 'close', 'no', 'false', 'offline'].includes(value)) return 'closed';
  return null;
}

export function jsonOr(value, fallback) {
  if (value === null || value === undefined) return fallback;
  return value;
}

export function safeInt(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
