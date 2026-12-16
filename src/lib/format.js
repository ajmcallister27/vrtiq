export const LIFT_TYPE_LABELS = {
  high_speed_quad: 'High-speed quad',
  six_pack: 'Six-pack',
  fixed_grip: 'Fixed grip',
  gondola: 'Gondola',
  surface: 'Surface lift',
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
};

export const PASS_TIER_LABELS = {
  independent: 'Independent',
  mid_tier: 'Mid-tier',
  mega_pass: 'Mega-pass',
};

export const GOAL_LABELS = {
  most_vert: 'Most vertical',
  blue_runs: 'Blue runs',
  shortest_lines: 'Shortest lines',
  balanced: 'Best overall',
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
  if (terrain === 'green') return 'bg-walkon text-walkontext border-emerald-200';
  if (terrain === 'blue') return 'bg-skyfill text-skytext border-sky-200';
  if (terrain === 'black') return 'bg-ink text-white border-ink';
  return 'bg-ink text-white border-ink ring-1 ring-inset ring-white/40';
}

export function terrainSymbol(terrain) {
  if (terrain === 'green') return '●';
  if (terrain === 'blue') return '■';
  if (terrain === 'black') return '◆';
  if (terrain === 'double_black') return '◆◆';
  return '•';
}
