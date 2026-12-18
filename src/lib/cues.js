// Shared phrasing for voice cues and on-screen next-lift cards.
// Kept short, calm, and natural so the cue is easy to follow on a chairlift.

function waitLabel(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value)) return 'a short wait';
  const rounded = Math.max(0, Math.round(value));
  return `${rounded} minute${rounded === 1 ? '' : 's'}`;
}

function sideSentence(primary) {
  if (!primary?.queue_side) return '';
  const label = String(primary.queue_side_label || `${primary.queue_side} line`).toLowerCase();
  const side = primary.queue_side === 'left' || primary.queue_side === 'right' ? primary.queue_side : '';
  return side
    ? ` Use the ${label}, on your ${side} as you ski toward the bottom of the lift.`
    : ` Use the ${label} as you ski toward the bottom of the lift.`;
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
  if (primary.via_lift_name) {
    return `${from}Take ${primary.via_lift_name} next, then ${primary.lift_name}${resort}. Your final goal is ${primary.lift_name}.${sideSentence(primary)} About ${minutes} at the bottom.`;
  }
  return `${from}Next up is ${primary.lift_name}${resort}.${sideSentence(primary)} About ${minutes} at the bottom.`;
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
  const otherResort = primary.resort_name && primary.resort_name !== sourceResort;
  if (primary.via_lift_name) {
    const goalResort = otherResort ? ` at ${primary.resort_name}` : '';
    return `${from}Take ${primary.via_lift_name} next. Your final goal is ${primary.lift_name}${goalResort}.${sideSentence(primary)} About ${minutes} min at the bottom.`;
  }
  const resort = otherResort ? `${primary.resort_name} · ` : '';
  return `${from}${resort}About ${minutes} min at the bottom.${sideSentence(primary)}`;
}

export function notificationTitle(primary) {
  if (primary?.lift_name) {
    return primary.via_lift_name ? `Final goal: ${primary.lift_name}` : `Next lift: ${primary.lift_name}`;
  }
  return 'No reachable lift right now';
}
