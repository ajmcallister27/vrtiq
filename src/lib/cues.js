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

function runsByTarget(primary) {
  const map = new Map();
  if (!Array.isArray(primary?.runs_to_take)) return map;
  for (const item of primary.runs_to_take) {
    if (item?.run_name && item?.to_lift_id) map.set(item.to_lift_id, item);
  }
  return map;
}

function directRun(runs, liftId) {
  if (runs.size === 0) return null;
  return runs.get(liftId) || [...runs.values()][0];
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
  const runs = runsByTarget(primary);
  if (primary.via_lift_name) {
    const firstRun = runs.get(primary.via_lift_id);
    const finalRun = runs.get(primary.lift_id);
    if (firstRun || finalRun) {
      const firstLeg = firstRun
        ? `Take ${firstRun.run_name} to ${primary.via_lift_name} next`
        : `Take ${primary.via_lift_name} next`;
      const finalLeg = finalRun
        ? `then ${finalRun.run_name} to ${primary.lift_name}`
        : `then ${primary.lift_name}`;
      return `${from}${firstLeg}, ${finalLeg}${resort}. Your final goal is ${primary.lift_name}.${sideSentence(primary)} About ${minutes} at the bottom.`;
    }
    return `${from}Take ${primary.via_lift_name} next, then ${primary.lift_name}${resort}. Your final goal is ${primary.lift_name}.${sideSentence(primary)} About ${minutes} at the bottom.`;
  }
  const run = directRun(runs, primary.lift_id);
  if (run) {
    return `${from}Take ${run.run_name} to ${primary.lift_name}${resort} next.${sideSentence(primary)} About ${minutes} at the bottom.`;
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

export function buildAlertsTestCue() {
  return 'This is what alerts will sound like.';
}

export function buildNotificationBody(primary, { fromLiftName = null, fromResortName = null } = {}) {
  if (!primary?.lift_name) return 'No open lift you can reach from here fits your goal right now.';
  const minutes = Math.max(0, Math.round(Number(primary.predicted_arrival_wait_minutes) || 0));
  const from = fromLiftName ? `From ${fromLiftName}. ` : '';
  const sourceResort = primary.from_resort_name || fromResortName;
  const otherResort = primary.resort_name && primary.resort_name !== sourceResort;
  const runs = runsByTarget(primary);
  if (primary.via_lift_name) {
    const goalResort = otherResort ? ` at ${primary.resort_name}` : '';
    const firstRun = runs.get(primary.via_lift_id);
    const finalRun = runs.get(primary.lift_id);
    if (firstRun || finalRun) {
      const firstLeg = firstRun
        ? `Take ${firstRun.run_name} to ${primary.via_lift_name} next`
        : `Take ${primary.via_lift_name} next`;
      const finalLeg = finalRun
        ? `, then ${finalRun.run_name} to ${primary.lift_name}${goalResort}`
        : `, then ${primary.lift_name}${goalResort}`;
      return `${from}${firstLeg}${finalLeg}. Your final goal is ${primary.lift_name}${goalResort}.${sideSentence(primary)} About ${minutes} min at the bottom.`;
    }
    return `${from}Take ${primary.via_lift_name} next. Your final goal is ${primary.lift_name}${goalResort}.${sideSentence(primary)} About ${minutes} min at the bottom.`;
  }
  const run = directRun(runs, primary.lift_id);
  if (run) {
    const goalResort = otherResort ? ` at ${primary.resort_name}` : '';
    return `${from}Take ${run.run_name} to ${primary.lift_name}${goalResort}. About ${minutes} min at the bottom.${sideSentence(primary)}`;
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
