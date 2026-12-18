// Shared list order: open items first, then on-hold lifts, then closed items.

export function liftStatusRank(status) {
  const value = String(status || '').trim().toLowerCase();
  if (value === 'open') return 0;
  if (value === 'hold' || value === 'wind_hold') return 1;
  return 2;
}

export function isOpenLift(lift) {
  return liftStatusRank(lift?.status) === 0;
}

function liftWait(lift) {
  const raw = lift?.state?.predicted_arrival_wait_minutes ?? lift?.state?.displayed_wait_minutes;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

/** Open lifts first by wait, then hold lifts, then closed lifts. */
export function sortLifts(lifts = []) {
  return [...lifts].sort((a, b) => {
    const rankDiff = liftStatusRank(a?.status) - liftStatusRank(b?.status);
    if (rankDiff !== 0) return rankDiff;
    if (liftStatusRank(a?.status) === 0) {
      const waitA = liftWait(a);
      const waitB = liftWait(b);
      if (waitA !== waitB && Number.isFinite(waitA) && Number.isFinite(waitB)) return waitA - waitB;
    }
    return String(a?.name || '').localeCompare(String(b?.name || ''));
  });
}

export function hasOpenLifts(resort) {
  if (Array.isArray(resort?.lifts)) return resort.lifts.some(isOpenLift);
  return Number(resort?.summary?.open_lifts_count) > 0;
}

function resortWait(resort) {
  const value = Number(resort?.summary?.avg_wait_minutes);
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

/** Resorts with open lifts first by average wait; resorts with no open lifts last. */
export function sortResorts(resorts = []) {
  return [...resorts].sort((a, b) => {
    const openA = hasOpenLifts(a);
    const openB = hasOpenLifts(b);
    if (openA !== openB) return openA ? -1 : 1;
    if (openA) {
      const waitA = resortWait(a);
      const waitB = resortWait(b);
      if (waitA !== waitB && Number.isFinite(waitA) && Number.isFinite(waitB)) return waitA - waitB;
    }
    return String(a?.name || '').localeCompare(String(b?.name || ''));
  });
}

/** Open runs first, then closed runs, each sorted by name. */
export function sortRuns(runs = []) {
  return [...runs].sort((a, b) => {
    const openDiff = Number(a?.status === 'open' ? 0 : 1) - Number(b?.status === 'open' ? 0 : 1);
    if (openDiff !== 0) return openDiff;
    return String(a?.name || '').localeCompare(String(b?.name || ''));
  });
}
