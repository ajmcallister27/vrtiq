// Pinned lifts and pinned-lift wait threshold alerts.

const PINS_KEY = 'vrtiq_pinned_lifts';
const ALERT_LEVELS_KEY = 'vrtiq_pinned_alert_levels';

function readJson(key, fallback) {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
}

export function getPinnedLiftIds() {
  const value = readJson(PINS_KEY, []);
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

export function setPinnedLiftIds(ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  writeJson(PINS_KEY, unique);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vrtiq:pins', { detail: unique }));
  return unique;
}

export function togglePinnedLift(id) {
  const current = getPinnedLiftIds();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  return setPinnedLiftIds(next);
}

export function getAlertLevels() {
  const value = readJson(ALERT_LEVELS_KEY, {});
  return value && typeof value === 'object' ? value : {};
}

export function setAlertLevels(levels) {
  writeJson(ALERT_LEVELS_KEY, levels || {});
}

/**
 * Pinned lifts alert when wait drops below 5 minutes (walk-on) or spikes above
 * 15 minutes (peak). Levels are returned with transition information so
 * notifications fire only when the threshold state changes.
 */
export function computePinnedAlerts(resorts, pinnedIds) {
  const pinned = new Set(pinnedIds || []);
  const previous = getAlertLevels();
  const nextLevels = {};
  const alerts = [];
  for (const resort of resorts || []) {
    for (const lift of resort.lifts || []) {
      if (!pinned.has(lift.id)) continue;
      if (lift.status !== 'open') {
        nextLevels[lift.id] = 'closed';
        continue;
      }
      const wait = Number(lift.state?.predicted_arrival_wait_minutes ?? lift.state?.displayed_wait_minutes ?? 0);
      let level = 'normal';
      if (wait < 5) level = 'walk_on';
      else if (wait > 15) level = 'peak';
      nextLevels[lift.id] = level;
      if (level !== 'normal') {
        alerts.push({
          lift_id: lift.id,
          lift_name: lift.name,
          resort_id: resort.id,
          resort_name: resort.name,
          wait_minutes: wait,
          level,
          changed: previous[lift.id] !== level,
          title: level === 'walk_on' ? `${lift.name} dropped under 5 min` : `${lift.name} spiked over 15 min`,
          message: level === 'walk_on'
            ? `${lift.name} at ${resort.name} is ${wait} min — walk on now.`
            : `${lift.name} at ${resort.name} is ${wait} min — consider another lift.`,
        });
      }
    }
  }
  return { alerts, nextLevels };
}
