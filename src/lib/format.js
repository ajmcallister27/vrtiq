// Shared formatting helpers for waits, dates, lift types, snow, and provenance.

export const LIFT_TYPE_LABELS = {
  high_speed_quad: 'High-speed quad',
  six_pack: 'Six-pack',
  fixed_grip: 'Fixed grip',
  gondola: 'Gondola',
  surface: 'Surface lift',
  magic_carpet: 'Magic Carpet',
};

export const STATUS_LABELS = {
  open: 'Open',
  closed: 'Closed',
  hold: 'On hold',
  wind_hold: 'Wind hold',
};

export const TERRAIN_LABELS = {
  green: 'Green',
  blue: 'Blue',
  black: 'Black',
  double_black: 'Double black',
  terrain_park: 'Terrain park',
};

export const PASS_TIER_LABELS = {
  independent: 'Independent',
  mid_tier: 'Mid-tier',
  mega_pass: 'Mega-pass',
};

export const GOAL_LABELS = {
  most_vert: 'Most vertical',
  green_runs: 'Green runs',
  blue_runs: 'Blue runs',
  black_runs: 'Black diamonds',
  double_black_runs: 'Double black diamonds',
  terrain_park: 'Terrain park',
  shortest_lines: 'Shortest lines',
  balanced: 'Best overall',
};

export const GOAL_DESCRIPTIONS = {
  most_vert: 'Most vertical per minute of wait + ride',
  green_runs: 'Green-rated terrain with the best vertical pace',
  blue_runs: 'Blue-rated terrain with the best vertical pace',
  black_runs: 'Black-rated terrain with the best vertical pace',
  double_black_runs: 'Double-black-rated terrain with the best vertical pace',
  terrain_park: 'Terrain park terrain with the best vertical pace',
  shortest_lines: 'Open lifts with an under-5-minute projected wait',
  balanced: 'Best mix of vertical, wait, and uphill capacity',
};

export const DATA_MODE_LABELS = {
  live: 'Live',
  blended: 'Live + forecast',
  predictive_forecast: 'Forecast',
};

export function dataModeLabel(mode) {
  return DATA_MODE_LABELS[mode] || 'Forecast';
}

export function waitTone(minutes) {
  const value = Number(minutes) || 0;
  if (value < 5) return 'walkon';
  if (value < 15) return 'moderate';
  return 'peak';
}

export function waitBadgeClass(minutes) {
  const tone = waitTone(minutes);
  if (tone === 'walkon') return 'bg-walkon text-walkontext';
  if (tone === 'moderate') return 'bg-modfill text-modtext';
  return 'bg-peakfill text-peaktext';
}

export function statusPillClass(status) {
  if (status === 'open') return 'bg-walkon text-walkontext';
  if (status === 'hold') return 'bg-modfill text-modtext';
  return 'bg-peakfill text-peaktext';
}

export function relativeMinutes(iso, nowMs = Date.now()) {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.floor((nowMs - time) / 60_000));
}

export function formatRelativeTime(iso, nowMs = Date.now()) {
  const mins = relativeMinutes(iso, nowMs);
  if (mins === null) return 'just now';
  if (mins < 1) return 'just now';
  if (mins === 1) return '1 min ago';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function formatClockTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatHour12(hour) {
  const h = Number(hour);
  if (!Number.isFinite(h)) return '';
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

/** Turn a resort report clock time such as 16:00 into 4:00 PM. */
export function formatScheduleClock(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return '';
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/** Short daily hours line from the resort report, focused on closing time. */
export function formatLiftSchedule(schedule) {
  const opens = formatScheduleClock(schedule?.opens_at);
  const closes = formatScheduleClock(schedule?.closes_at);
  if (opens && closes) return `Open ${opens}\u2013${closes}`;
  if (closes) return `Closes ${closes}`;
  if (opens) return `Opens ${opens}`;
  return null;
}

export function snowEffectText(forecast) {
  const basis = forecast?.snow_basis || 'none';
  if (basis !== 'measured') return 'Snow effect not measured yet';
  const impact = Number(forecast?.snow_impact_minutes || 0);
  if (impact > 0) return `Snow adds about ${impact} min to this forecast`;
  if (impact < 0) return `Snow lowers this forecast by about ${Math.abs(impact)} min`;
  return 'Snow does not change this forecast';
}

export function snowBasisText(forecast) {
  if (!forecast || forecast.snow_basis !== 'measured') {
    return 'Measured from real rider wait reports. Not enough snow-day reports yet.';
  }
  const samples = Number(forecast.snow_samples || 0);
  if (samples <= 0) return 'Measured from real rider wait reports at this mountain.';
  return `Measured from ${samples.toLocaleString()} rider wait report${samples === 1 ? '' : 's'} at this mountain.`;
}

export function resortAverageWaitText(summary) {
  if (!summary || Number(summary.open_lifts_count || 0) === 0 || summary.avg_wait_minutes === null || summary.avg_wait_minutes === undefined) {
    return null;
  }
  return `Average ${summary.avg_wait_minutes} min`;
}

export function provenanceText(state) {
  if (!state) return '';
  if (state.data_mode === 'live') {
    return `Live reading · updated ${formatRelativeTime(state.last_live_reading_at || state.updated_at)}`;
  }
  if (state.data_mode === 'blended') {
    return `Live reading + forecast · updated ${formatRelativeTime(state.last_live_reading_at || state.updated_at)}`;
  }
  return `Forecast · updated ${formatRelativeTime(state.updated_at)}`;
}

export function forecastDayLabel(dateStr) {
  if (!dateStr) return '';
  const pad = (value) => String(value).padStart(2, '0');
  const toKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (dateStr === toKey(today)) return 'Today';
  if (dateStr === toKey(tomorrow)) return 'Tomorrow';
  const parsed = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString([], { weekday: 'short' });
}

export function formatWaitMinutes(minutes) {
  if (minutes === null || minutes === undefined || minutes === '') return '';
  const value = Number(minutes);
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded} min`;
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const parsed = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function terrainBadgeClass(terrain) {
  if (terrain === 'green') return 'bg-walkon text-walkontext border-line';
  if (terrain === 'blue') return 'bg-skyfill text-skytext border-skyborder';
  if (terrain === 'black') return 'bg-ink text-onink border-ink';
  if (terrain === 'terrain_park') return 'bg-modfill text-modtext border-line';
  return 'bg-ink text-onink border-ink ring-1 ring-inset ring-onink/40';
}

export function terrainSymbol(terrain) {
  if (terrain === 'green') return '●';
  if (terrain === 'blue') return '■';
  if (terrain === 'black') return '◆';
  if (terrain === 'double_black') return '◆◆';
  if (terrain === 'terrain_park') return '✦';
  return '•';
}
