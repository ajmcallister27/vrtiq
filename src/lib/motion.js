// Turn phone barometer or GPS elevation samples into "chair is moving" or
// "chair is stopped". Raw sensor readings stay on the phone.

export const DEFAULT_MOVING_SPEED_MPS = 0.4;
export const DEFAULT_STOPPED_AFTER_MS = 12000;
export const DEFAULT_MOVING_CONFIRM_MS = 2000;
export const BAROMETER_WINDOW_MS = 6000;
export const GPS_WINDOW_MS = 45000;

/** Convert air pressure in hPa to altitude in meters above sea level. */
export function pressureHpaToAltitudeMeters(pressureHpa) {
  const p = Number(pressureHpa);
  if (!Number.isFinite(p) || p <= 0) return null;
  return 44330 * (1 - Math.pow(p / 1013.25, 1 / 5.255));
}

/** Least-squares vertical speed in meters per second for altitude samples. */
export function verticalSlopeMps(samples = []) {
  const valid = (samples || [])
    .map((sample) => ({
      altitudeMeters: Number(sample?.altitudeMeters),
      timestampMs: Number(sample?.timestampMs),
    }))
    .filter((sample) => Number.isFinite(sample.altitudeMeters) && Number.isFinite(sample.timestampMs))
    .sort((a, b) => a.timestampMs - b.timestampMs);
  if (valid.length < 2) return null;
  const firstMs = valid[0].timestampMs;
  let sumT = 0;
  let sumA = 0;
  let sumTT = 0;
  let sumTA = 0;
  for (const sample of valid) {
    const t = (sample.timestampMs - firstMs) / 1000;
    const a = sample.altitudeMeters;
    sumT += t;
    sumA += a;
    sumTT += t * t;
    sumTA += t * a;
  }
  const n = valid.length;
  const denom = n * sumTT - sumT * sumT;
  if (!(denom > 0)) return null;
  return (n * sumTA - sumT * sumA) / denom;
}

/**
 * Track chair motion from a stream of altitude samples. A chair is "moving"
 * when altitude changes up or down faster than the threshold. It is "stopped"
 * after altitude stays flat for a few seconds. State changes are confirmed for
 * a short time so sensor noise does not flicker the result.
 */
export class ChairMotionTracker {
  constructor({
    source = 'barometer',
    movingSpeedMps = DEFAULT_MOVING_SPEED_MPS,
    stoppedAfterMs = source === 'barometer' ? DEFAULT_STOPPED_AFTER_MS : 30000,
    movingConfirmMs = source === 'barometer' ? DEFAULT_MOVING_CONFIRM_MS : 8000,
    windowMs = source === 'barometer' ? BAROMETER_WINDOW_MS : GPS_WINDOW_MS,
    minSpanMs = source === 'barometer' ? 2000 : 8000,
  } = {}) {
    this.source = source;
    this.movingSpeedMps = movingSpeedMps;
    this.stoppedAfterMs = stoppedAfterMs;
    this.movingConfirmMs = movingConfirmMs;
    this.windowMs = windowMs;
    this.minSpanMs = minSpanMs;
    this.samples = [];
    this.state = 'unknown';
    this.candidate = null;
    this.candidateSinceMs = null;
    this.stateSinceMs = null;
    this.speed = 0;
    this.lastTimestampMs = null;
  }

  addSample({ altitudeMeters, pressureHpa = null, timestampMs = Date.now(), source = null } = {}) {
    let altitude = Number(altitudeMeters);
    if (altitudeMeters === null || altitudeMeters === undefined || !Number.isFinite(altitude)) {
      altitude = pressureHpa === null || pressureHpa === undefined ? null : pressureHpaToAltitudeMeters(pressureHpa);
    }
    const ts = Number(timestampMs);
    if (altitude === null || !Number.isFinite(altitude) || !Number.isFinite(ts)) return this.getSnapshot();
    if (source && source !== this.source) return this.getSnapshot();
    this.lastTimestampMs = ts;
    this.samples.push({ altitudeMeters: altitude, timestampMs: ts });
    this.samples = this.samples
      .filter((sample) => sample.timestampMs <= ts + 2000 && ts - sample.timestampMs <= this.windowMs)
      .sort((a, b) => a.timestampMs - b.timestampMs);

    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const span = last.timestampMs - first.timestampMs;
    if (this.samples.length >= 2 && span >= this.minSpanMs) {
      const slope = verticalSlopeMps(this.samples);
      if (slope !== null) {
        this.speed = slope;
        const candidate = Math.abs(slope) >= this.movingSpeedMps ? 'moving' : 'stopped';
        if (candidate !== this.candidate) {
          this.candidate = candidate;
          this.candidateSinceMs = ts;
        }
        const candidateForMs = ts - this.candidateSinceMs;
        if (this.state === 'unknown') {
          if (candidate === 'moving' && candidateForMs >= this.movingConfirmMs) {
            this.setState('moving');
          } else if (candidate === 'stopped' && candidateForMs >= this.stoppedAfterMs) {
            this.setState('stopped');
          }
        } else if (this.state === 'moving' && candidate === 'stopped' && candidateForMs >= this.stoppedAfterMs) {
          this.setState('stopped');
        } else if (this.state === 'stopped' && candidate === 'moving' && candidateForMs >= this.movingConfirmMs) {
          this.setState('moving');
        }
      }
    }
    return this.getSnapshot();
  }

  setState(next) {
    this.state = next;
    this.stateSinceMs = this.candidateSinceMs === null ? this.lastTimestampMs : this.candidateSinceMs;
  }

  reset() {
    this.samples = [];
    this.state = 'unknown';
    this.candidate = null;
    this.candidateSinceMs = null;
    this.stateSinceMs = null;
    this.speed = 0;
  }

  getSnapshot(nowMs = this.lastTimestampMs ?? Date.now()) {
    const forMs = this.stateSinceMs === null ? 0 : Math.max(0, nowMs - this.stateSinceMs);
    return {
      state: this.state,
      source: this.source,
      vertical_speed_mps: Math.round((Number(this.speed) || 0) * 100) / 100,
      for_seconds: Math.round(forMs / 1000),
      updated_at: new Date(nowMs).toISOString(),
    };
  }
}

export function emptyMotionSnapshot() {
  return { state: 'unknown', source: null, vertical_speed_mps: 0, for_seconds: 0, updated_at: null };
}
