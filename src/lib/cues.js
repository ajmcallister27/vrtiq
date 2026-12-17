// Shared phrasing for voice cues and on-screen next-lift cards.
// Kept short, calm, and natural so the cue is easy to follow on a chairlift.

function waitLabel(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value)) return 'a short wait';
  const rounded = Math.max(0, Math.round(value));
  return `${rounded} minute${rounded === 1 ? '' : 's'}`;
}

export function buildNextLiftCue({ primary, fromLiftName = null, resortName = null } = {}) {
  const from = fromLiftName ? `That was ${fromLiftName}. ` : '';
  if (!primary?.lift_name) {
    return `${from}No open lift you can reach from here fits your goal right now.`;
  }
  const minutes = waitLabel(primary.predicted_arrival_wait_minutes);
  const resort = resortName && primary.resort_name && resortName !== primary.resort_name
    ? ` over at ${primary.resort_name}`
    : '';
  return `${from}Next up is ${primary.lift_name}${resort}. About ${minutes} at the bottom.`;
}

export function buildNoLiftCue({ fromLiftName = null } = {}) {
  const from = fromLiftName ? `That was ${fromLiftName}. ` : '';
  return `${from}No open lift you can reach from here fits your goal right now.`;
}

export function buildVoiceStartCue() {
  return 'Voice cues are on. When you get off a lift, I will call out the best next lift.';
}

export function buildNotificationBody(primary, { fromLiftName = null, fromResortName = null } = {}) {
  if (!primary?.lift_name) return 'No open lift you can reach from here fits your goal right now.';
  const minutes = Math.max(0, Math.round(Number(primary.predicted_arrival_wait_minutes) || 0));
  const from = fromLiftName ? `From ${fromLiftName}. ` : '';
  const sourceResort = primary.from_resort_name || fromResortName;
  const resort = primary.resort_name && primary.resort_name !== sourceResort ? `${primary.resort_name} · ` : '';
  return `${from}${resort}About ${minutes} min at the bottom.`;
}

export function notificationTitle(primary) {
  return primary?.lift_name ? `Next lift: ${primary.lift_name}` : 'No reachable lift right now';
}
