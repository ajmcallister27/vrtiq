// Measured lift ride times from anonymous app presence transitions.

export const RIDE_TIME_WINDOW_DAYS = 30;
export const RIDE_TIME_MAX_SAMPLES = 30;
export const MIN_RIDE_SECONDS = 20;
export const MAX_RIDE_SECONDS = 3600;

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/**
 * Summarize recent app rides for one lift. The current time is the median of
 * the latest rides in the window, so one stopped chair or long ride does not
 * move it much. Official time stays separate.
 */
export function summarizeRideTimes(rows = [], {
  officialMinutes = null,
  windowDays = RIDE_TIME_WINDOW_DAYS,
  now = null,
} = {}) {
  const official = Number(officialMinutes);
  const officialValue = Number.isFinite(official) && official > 0 ? round1(official) : null;
  const nowMs = now ? new Date(now).getTime() : null;
  const cutoffMs = nowMs !== null && Number.isFinite(nowMs)
    ? nowMs - windowDays * 24 * 3600_000
    : null;
  const list = (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      seconds: Number(row?.ride_seconds),
      recordedAt: row?.recorded_at_utc || null,
      recordedMs: new Date(row?.recorded_at_utc || 0).getTime(),
    }))
    .filter((row) => Number.isFinite(row.seconds)
      && row.seconds >= MIN_RIDE_SECONDS
      && row.seconds <= MAX_RIDE_SECONDS
      && Number.isFinite(row.recordedMs)
      && (cutoffMs === null || row.recordedMs >= cutoffMs))
    .sort((a, b) => b.recordedMs - a.recordedMs)
    .slice(0, RIDE_TIME_MAX_SAMPLES);

  if (list.length === 0) {
    return {
      official_minutes: officialValue,
      current_minutes: null,
      sample_count: 0,
      window_days: windowDays,
      basis: 'median',
      updated_at: null,
    };
  }

  const sortedSeconds = list.map((row) => row.seconds).sort((a, b) => a - b);
  const middle = Math.floor(sortedSeconds.length / 2);
  const medianSeconds = sortedSeconds.length % 2 === 1
    ? sortedSeconds[middle]
    : (sortedSeconds[middle - 1] + sortedSeconds[middle]) / 2;

  return {
    official_minutes: officialValue,
    current_minutes: round1(medianSeconds / 60),
    sample_count: list.length,
    window_days: windowDays,
    basis: 'median',
    updated_at: list[0].recordedAt,
  };
}
