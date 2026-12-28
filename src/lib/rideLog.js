// Local ride log: one entry for each lift ride, with wait, ride time, and
// phone elevation gain. Disputed waits and elevation estimates stay on this
// device and are never sent to the server.

import { useSyncExternalStore } from 'react';

export const RIDE_LOG_KEY = 'vrtiq_ride_log_v1';
export const MAX_RIDES = 500;

let cache = null;
let snapshotCache = [];
const listeners = new Set();

function hasStorage() {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function readStorage() {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(RIDE_LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStorage(list) {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(RIDE_LOG_KEY, JSON.stringify(list));
  } catch { /* storage full: keep the in-memory log */ }
}

function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `ride-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalizeRide(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const loadUtc = isoOrNull(raw.load_utc || raw.queue_entry_utc || raw.created_at) || new Date().toISOString();
  const status = raw.status === 'riding' ? 'riding' : 'completed';
  const baseFt = numberOrNull(raw.estimated_base_elevation_ft);
  const topFt = numberOrNull(raw.estimated_top_elevation_ft);
  const waitSeconds = numberOrNull(raw.wait_seconds);
  const waitSource = raw.wait_source === 'user'
    ? 'user'
    : raw.wait_source === 'auto'
      ? 'auto'
      : (raw.wait_source === undefined && waitSeconds !== null ? 'auto' : null);
  return {
    id: String(raw.id || newId()),
    resort_id: raw.resort_id || null,
    resort_name: raw.resort_name || '',
    lift_id: raw.lift_id || null,
    lift_name: raw.lift_name || 'Unknown lift',
    status,
    source: raw.source === 'manual' ? 'manual' : 'automatic',
    queue_entry_utc: isoOrNull(raw.queue_entry_utc),
    load_utc: loadUtc,
    top_unload_utc: isoOrNull(raw.top_unload_utc),
    detected_wait_seconds: numberOrNull(raw.detected_wait_seconds),
    wait_seconds: waitSeconds,
    wait_source: waitSource,
    detected_ride_seconds: numberOrNull(raw.detected_ride_seconds),
    ride_seconds: numberOrNull(raw.ride_seconds),
    ride_source: raw.ride_source === 'user' ? 'user' : (raw.ride_source === 'auto' ? 'auto' : null),
    elevation_gain_m: numberOrNull(raw.elevation_gain_m),
    estimated_base_elevation_ft: baseFt,
    estimated_top_elevation_ft: topFt,
    estimated_vertical_feet: numberOrNull(raw.estimated_vertical_feet)
      ?? (baseFt !== null && topFt !== null ? Math.max(0, Math.round(topFt - baseFt)) : null),
    estimate_basis: ['elevation', 'timer', 'other'].includes(raw.estimate_basis) ? raw.estimate_basis : null,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 280) : '',
    corrected: Boolean(raw.corrected),
    corrected_at: isoOrNull(raw.corrected_at),
    ended_by: raw.ended_by || null,
    created_at: isoOrNull(raw.created_at) || loadUtc,
    updated_at: isoOrNull(raw.updated_at) || loadUtc,
  };
}

function sortRides(list) {
  return [...list].sort((a, b) => {
    const aTime = new Date(a.top_unload_utc || a.load_utc || a.created_at || 0).getTime();
    const bTime = new Date(b.top_unload_utc || b.load_utc || b.created_at || 0).getTime();
    return bTime - aTime;
  });
}

function loadFromStorage() {
  const rides = readStorage().map(normalizeRide).filter(Boolean);
  // A page reload ends a ride that was still open in the old page session.
  // Keep the entry so the rider can still correct or remove it.
  let changed = false;
  const settled = rides.map((ride) => {
    if (ride.status !== 'riding') return ride;
    changed = true;
    return {
      ...ride,
      status: 'completed',
      ended_by: ride.ended_by || 'app_reload',
      updated_at: new Date().toISOString(),
    };
  });
  const sorted = sortRides(settled).slice(0, MAX_RIDES);
  if (changed) writeStorage(sorted);
  return sorted;
}

function emit() {
  snapshotCache = cache || [];
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* ignore listener errors */ }
  }
}

function ensureLoaded() {
  if (cache === null) {
    cache = loadFromStorage();
    snapshotCache = cache;
  }
  return cache;
}

function commit(next) {
  cache = sortRides(next).slice(0, MAX_RIDES);
  snapshotCache = cache;
  writeStorage(cache);
  emit();
}

export function getRidesSnapshot() {
  return ensureLoaded();
}

export function subscribeRides(listener) {
  ensureLoaded();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRideLog() {
  return useSyncExternalStore(subscribeRides, getRidesSnapshot, getRidesSnapshot);
}

/** Test/reset helper: forget the in-memory cache and reload from storage. */
export function resetRideLogCache() {
  cache = null;
  snapshotCache = [];
}

/** Test helper: drop all saved rides. */
export function clearRideLog() {
  commit([]);
}

export function createRide(input = {}) {
  const now = new Date().toISOString();
  const ride = normalizeRide({
    ...input,
    id: input.id || newId(),
    status: input.status || 'riding',
    source: input.source === 'manual' ? 'manual' : 'automatic',
    created_at: input.created_at || now,
    updated_at: now,
  });
  commit([ride, ...ensureLoaded()]);
  return ride;
}

export function updateRide(id, patch = {}) {
  const rides = ensureLoaded();
  const current = rides.find((ride) => ride.id === id);
  if (!current) return null;
  const next = normalizeRide({
    ...current,
    ...patch,
    id: current.id,
    created_at: current.created_at,
    updated_at: new Date().toISOString(),
  });
  commit(rides.map((ride) => (ride.id === id ? next : ride)));
  return next;
}

export function completeRide(id, patch = {}) {
  const rides = ensureLoaded();
  const current = rides.find((ride) => ride.id === id);
  if (!current) return null;
  const detectedWait = patch.detected_wait_seconds !== undefined
    ? numberOrNull(patch.detected_wait_seconds)
    : (current.detected_wait_seconds ?? current.wait_seconds);
  const detectedRide = patch.detected_ride_seconds !== undefined
    ? numberOrNull(patch.detected_ride_seconds)
    : (patch.ride_seconds !== undefined ? numberOrNull(patch.ride_seconds) : current.detected_ride_seconds);
  const next = normalizeRide({
    ...current,
    ...patch,
    status: 'completed',
    top_unload_utc: patch.top_unload_utc || new Date().toISOString(),
    detected_wait_seconds: detectedWait,
    detected_ride_seconds: detectedRide,
    wait_seconds: current.wait_source === 'user' ? current.wait_seconds : detectedWait,
    ride_seconds: current.ride_source === 'user' ? current.ride_seconds : detectedRide,
    updated_at: new Date().toISOString(),
  });
  commit(rides.map((ride) => (ride.id === id ? next : ride)));
  return next;
}

/** Apply a rider dispute/correction. User estimates replace automatic values. */
export function correctRide(id, patch = {}) {
  const rides = ensureLoaded();
  const current = rides.find((ride) => ride.id === id);
  if (!current) return null;
  const baseFt = patch.estimated_base_elevation_ft !== undefined
    ? numberOrNull(patch.estimated_base_elevation_ft)
    : current.estimated_base_elevation_ft;
  const topFt = patch.estimated_top_elevation_ft !== undefined
    ? numberOrNull(patch.estimated_top_elevation_ft)
    : current.estimated_top_elevation_ft;
  const waitProvided = Object.prototype.hasOwnProperty.call(patch, 'wait_seconds');
  const rideProvided = Object.prototype.hasOwnProperty.call(patch, 'ride_seconds');
  const nextWait = waitProvided ? numberOrNull(patch.wait_seconds) : current.wait_seconds;
  const nextRide = rideProvided ? numberOrNull(patch.ride_seconds) : current.ride_seconds;
  const now = new Date().toISOString();
  const next = normalizeRide({
    ...current,
    source: patch.source === 'manual' ? 'manual' : current.source,
    ...(patch.lift_id !== undefined ? { lift_id: patch.lift_id } : {}),
    ...(patch.lift_name !== undefined ? { lift_name: patch.lift_name } : {}),
    ...(patch.resort_id !== undefined ? { resort_id: patch.resort_id } : {}),
    ...(patch.resort_name !== undefined ? { resort_name: patch.resort_name } : {}),
    wait_seconds: nextWait,
    wait_source: waitProvided && nextWait !== null ? 'user' : (waitProvided ? null : current.wait_source),
    ride_seconds: nextRide,
    ride_source: rideProvided && nextRide !== null ? 'user' : (rideProvided ? null : current.ride_source),
    estimated_base_elevation_ft: baseFt,
    estimated_top_elevation_ft: topFt,
    estimated_vertical_feet: baseFt !== null && topFt !== null ? Math.max(0, Math.round(topFt - baseFt)) : null,
    estimate_basis: patch.estimate_basis !== undefined
      ? (['elevation', 'timer', 'other'].includes(patch.estimate_basis) ? patch.estimate_basis : null)
      : current.estimate_basis,
    note: patch.note !== undefined ? String(patch.note || '').slice(0, 280) : current.note,
    corrected: true,
    corrected_at: now,
    updated_at: now,
  });
  commit(rides.map((ride) => (ride.id === id ? next : ride)));
  return next;
}

export function deleteRide(id) {
  const rides = ensureLoaded();
  const next = rides.filter((ride) => ride.id !== id);
  if (next.length === rides.length) return false;
  commit(next);
  return true;
}

export function getActiveRide() {
  return ensureLoaded().find((ride) => ride.status === 'riding') || null;
}

export function findRideForLift(liftId, atIso = null) {
  const rides = ensureLoaded();
  const active = rides.find((ride) => ride.status === 'riding' && ride.lift_id === liftId);
  if (active) return active;
  if (!atIso) return null;
  const target = new Date(atIso).getTime();
  return rides.find((ride) => {
    if (ride.lift_id !== liftId || !ride.top_unload_utc) return false;
    const diff = Math.abs(new Date(ride.top_unload_utc).getTime() - target);
    return diff <= 120_000;
  }) || null;
}

export function metersToFeet(meters) {
  const value = Number(meters);
  return Number.isFinite(value) ? Math.round(value * 3.28084) : null;
}

export function formatDurationSeconds(seconds) {
  const value = Number(seconds);
  if (seconds === null || seconds === undefined || seconds === '' || !Number.isFinite(value) || value < 0) return '';
  const total = Math.round(value);
  if (total < 60) return `${total} sec`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (rest === 0) return `${minutes} min`;
  if (minutes >= 10) return `${Math.round(total / 60)} min`;
  return `${minutes} min ${rest} sec`;
}

export function formatWaitSeconds(seconds) {
  const value = Number(seconds);
  if (seconds === null || seconds === undefined || seconds === '' || !Number.isFinite(value)) return 'Wait not recorded';
  if (Math.round(value) <= 0) return 'Walk-on';
  return `Waited ${formatDurationSeconds(value)}`;
}

export function formatElapsedClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(minutes).padStart(hours > 0 ? 2 : 1, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function localDateKey(value) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== RIDE_LOG_KEY) return;
    cache = loadFromStorage();
    emit();
  });
}
