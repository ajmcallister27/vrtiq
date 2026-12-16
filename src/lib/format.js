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
  hold: 'Hold',
  wind_hold: 'Wind Hold',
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
  most_vert: 'Most Vert',
  blue_runs: 'Stick to Blue Runs',
  shortest_lines: 'Shortest Lines (< 5m)',
  balanced: 'Balanced',
};

export const SPONSOR_CATEGORY_LABELS = {
  lodge_dining: 'Lodge dining',
  ski_shop: 'Ski shop',
  rental_tune: 'Rental / tune',
};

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
  if (mins === 1) return '1m ago';
  if (mins < 60) return `${mins}m ago`;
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
