import { all, get, parseJsonColumn } from './db.js';
import { computePredictiveBase, getLiftStateRow, hydrateLiftRow, recalculateLiftWaitState } from './forecast.js';
import { getLatestSnow, hydrateResortRow, serializeSnow } from './board.js';
import { clamp, getDayType, getLocalParts, nowIso } from './util.js';

export const HEATMAP_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
export const STAFFING_WAIT_THRESHOLD_MINUTES = 15;
export const STAFFING_UTILIZATION_THRESHOLD_PCT = 85;
export const UTILIZATION_REFERENCE_WAIT_MINUTES = 15;
export const LUNCH_HOURS = [11, 12, 13, 14];

/**
 * Queue volume compared with what a lift can move in 15 minutes.
 * At a 15-minute queue the line holds 15 * capacity/60 riders, equal to a
 * quarter-hour of uphill capacity, so 100% means the line is one full
 * 15-minute capacity cycle deep.
 */
export function utilizationPct(waitMinutes) {
  const wait = Number(waitMinutes) || 0;
  return clamp(Math.round((wait / UTILIZATION_REFERENCE_WAIT_MINUTES) * 100), 0, 130);
}

export function buildLodgeSurge(lunchHourly, allDayAverages) {
  const maxDaily = Math.max(...allDayAverages, 1);
  const hourly = lunchHourly.map((entry) => ({
    hour: entry.hour,
    avg_wait_minutes: Math.round(entry.avg_wait_minutes),
    lodge_index: clamp(Math.round((entry.avg_wait_minutes / maxDaily) * 100), 0, 100),
  }));
  const peak = [...hourly].sort((a, b) => b.avg_wait_minutes - a.avg_wait_minutes || a.hour - b.hour)[0] || {
    hour: 12,
    avg_wait_minutes: 0,
    lodge_index: 0,
  };
  const peakIndex = peak.lodge_index;
  const peakAvg = peak.avg_wait_minutes;
  let level = 'normal';
  if (peakIndex >= 80 && peakAvg >= 12) level = 'high';
  else if (peakIndex >= 55 || peakAvg >= 9) level = 'elevated';
  const probability = clamp(Math.round(peakIndex * (peakAvg >= 8 ? 0.9 : 0.55)), 15, 96);
  const message = level === 'high'
    ? `Midday lodge surge likely around ${formatHour(peak.hour)} — base lodges and cafes should add capacity from 11:00 to 14:00.`
    : level === 'elevated'
      ? `Moderate midday lodge traffic expected, peaking near ${formatHour(peak.hour)}.`
      : `No significant midday lodge surge predicted; normal lunch staffing should hold.`;

  return {
    window: '11:00–14:00',
    peak_hour: peak.hour,
    peak_label: formatHour(peak.hour),
    peak_avg_wait_minutes: peakAvg,
    surge_probability_pct: probability,
    level,
    message,
    hourly,
  };
}

function formatHour(hour) {
  const h = Number(hour);
  if (h === 0) return '12:00 AM';
  if (h === 12) return '12:00 PM';
  return h > 12 ? `${h - 12}:00 PM` : `${h}:00 AM`;
}

export async function buildB2BOverview(db, { resortId, now = new Date() } = {}) {
  const rawResort = await get(db, 'SELECT * FROM resorts WHERE id = ?', resortId);
  if (!rawResort) throw Object.assign(new Error('Resort not found'), { statusCode: 404 });
  const resort = hydrateResortRow(rawResort);
  const snow = await getLatestSnow(db, resortId);
  const local = getLocalParts(resort.timezone, now);
  const dayType = getDayType(local);

  const lifts = (await all(db, 'SELECT * FROM lifts WHERE resort_id = ? ORDER BY name ASC', resortId)).map(hydrateLiftRow);
  const curvesByLift = new Map();
  for (const lift of lifts) {
    curvesByLift.set(lift.id, await all(db, 'SELECT * FROM historical_wait_curves WHERE lift_id = ?', lift.id));
  }

  const currentStates = new Map();
  for (const lift of lifts) {
    let state = await getLiftStateRow(db, lift.id);
    if (!state) {
      await recalculateLiftWaitState(db, lift.id, { now });
      state = await getLiftStateRow(db, lift.id);
    }
    currentStates.set(lift.id, state);
  }

  const predictedForHour = (lift, hour) => {
    const computed = computePredictiveBase({
      targetLift: lift,
      allLifts: lifts,
      curvesByLift,
      curves: curvesByLift.get(lift.id) || [],
      snow,
      dayType,
      hourLocal: hour,
    });
    return Math.max(0, Math.round(computed.base_wait_minutes));
  };

  // Hourly heatmap and resort-wide hour averages.
  const hourAverages = new Map(HEATMAP_HOURS.map((hour) => [hour, []]));
  const heatmapLifts = lifts.map((lift) => {
    const cells = HEATMAP_HOURS.map((hour) => {
      const isOpen = lift.status === 'open';
      const wait = isOpen ? predictedForHour(lift, hour) : 0;
      if (isOpen) hourAverages.get(hour).push(wait);
      return {
        hour,
        is_open: isOpen,
        predicted_wait_minutes: wait,
        utilization_pct: isOpen ? utilizationPct(wait) : 0,
        queue_riders_estimate: Math.round((wait * lift.uphill_capacity_per_hour) / 60),
      };
    });
    const state = currentStates.get(lift.id);
    const currentWait = Math.max(Number(state?.displayed_wait_minutes || 0), Number(state?.predicted_arrival_wait_minutes || 0));
    return {
      lift_id: lift.id,
      lift_name: lift.name,
      status: lift.status,
      uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
      vertical_feet: lift.vertical_feet,
      active_runs_count: lift.active_runs_count,
      total_runs_count: lift.total_runs_count,
      terrain_difficulty: lift.terrain_difficulty,
      cells,
      current: {
        displayed_wait_minutes: Number(state?.displayed_wait_minutes || 0),
        predicted_arrival_wait_minutes: Number(state?.predicted_arrival_wait_minutes || 0),
        data_mode: state?.data_mode || 'predictive_forecast',
        confidence_score: Number(state?.confidence_score || 0.4),
        utilization_pct: lift.status === 'open' ? utilizationPct(currentWait) : 0,
        queue_riders_estimate: Math.round((currentWait * lift.uphill_capacity_per_hour) / 60),
      },
    };
  });

  const hourAveragesSummary = HEATMAP_HOURS.map((hour) => {
    const values = hourAverages.get(hour);
    return {
      hour,
      avg_wait_minutes: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0,
      open_lifts: values.length,
    };
  });

  // Dynamic staffing alerts.
  const staffingAlerts = [];
  for (const lift of lifts) {
    if (lift.status !== 'open') continue;
    const state = currentStates.get(lift.id);
    const displayed = Number(state?.displayed_wait_minutes || 0);
    const arrival = Number(state?.predicted_arrival_wait_minutes || 0);
    const queueWait = Math.max(displayed, arrival);
    const util = utilizationPct(queueWait);
    const signals = [];
    if (queueWait >= STAFFING_WAIT_THRESHOLD_MINUTES) signals.push(`${queueWait} min queue (15+ threshold)`);
    if (util >= STAFFING_UTILIZATION_THRESHOLD_PCT) signals.push(`${util}% of 15-min capacity (85%+ threshold)`);
    if (signals.length === 0) continue;
    const critical = queueWait >= 20 || util >= 125;
    staffingAlerts.push({
      lift_id: lift.id,
      lift_name: lift.name,
      severity: critical ? 'critical' : 'warning',
      queue_wait_minutes: queueWait,
      displayed_wait_minutes: displayed,
      predicted_arrival_wait_minutes: arrival,
      utilization_pct: util,
      uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
      signals,
      recommended_action: critical
        ? 'Add 2 line hosts, open the overflow maze lane, and check chair loading cadence.'
        : 'Add 1 line host and split the queue before the next surge.',
    });
  }
  staffingAlerts.sort((a, b) => b.queue_wait_minutes - a.queue_wait_minutes || a.lift_name.localeCompare(b.lift_name));

  // Grooming priority: estimated hourly skier traffic per lift pod.
  const groomingRaw = lifts
    .filter((lift) => lift.status === 'open')
    .map((lift) => {
      const activeRatio = lift.total_runs_count > 0
        ? clamp(lift.active_runs_count / lift.total_runs_count, 0, 1)
        : 0.5;
      const verticalFactor = 1 + clamp((Number(lift.vertical_feet) || 0) / 6000, 0, 0.25);
      const estimatedHourlyRiders = Math.round(lift.uphill_capacity_per_hour * (0.55 + 0.25 * activeRatio) * verticalFactor);
      return {
        lift_id: lift.id,
        lift_name: lift.name,
        active_runs_count: lift.active_runs_count,
        total_runs_count: lift.total_runs_count,
        terrain_difficulty: lift.terrain_difficulty,
        uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
        estimated_hourly_riders: estimatedHourlyRiders,
      };
    });
  const maxTraffic = Math.max(1, ...groomingRaw.map((item) => item.estimated_hourly_riders));
  const groomingPriority = groomingRaw
    .map((item) => {
      const priorityIndex = Math.round((item.estimated_hourly_riders / maxTraffic) * 100);
      return {
        ...item,
        priority_index: priorityIndex,
        priority: priorityIndex >= 72 ? 'high' : priorityIndex >= 45 ? 'medium' : 'low',
        recommended_grooming_hours: 2 + Math.round(priorityIndex / 25),
        note: priorityIndex >= 72
          ? 'Groom first tonight — highest skier traffic in this lift pod.'
          : priorityIndex >= 45
            ? 'Groom in the main overnight block.'
            : 'Touch up if time allows after high-traffic pods.',
      };
    })
    .sort((a, b) => b.priority_index - a.priority_index || a.lift_name.localeCompare(b.lift_name));

  const openLifts = lifts.filter((lift) => lift.status === 'open');
  const openStates = openLifts.map((lift) => currentStates.get(lift.id)).filter(Boolean);
  const avgDisplayed = openStates.length
    ? Math.round(openStates.reduce((sum, state) => sum + Number(state.displayed_wait_minutes || 0), 0) / openStates.length)
    : 0;
  const avgArrival = openStates.length
    ? Math.round(openStates.reduce((sum, state) => sum + Number(state.predicted_arrival_wait_minutes || 0), 0) / openStates.length)
    : 0;

  const lunchHourly = LUNCH_HOURS.map((hour) => ({
    hour,
    avg_wait_minutes: hourAveragesSummary.find((entry) => entry.hour === hour)?.avg_wait_minutes || 0,
  }));
  const lodgeSurge = buildLodgeSurge(lunchHourly, hourAveragesSummary.map((entry) => entry.avg_wait_minutes));

  return {
    generated_at: nowIso(now),
    resort: {
      id: resort.id,
      name: resort.name,
      region: resort.region,
      timezone: resort.timezone,
      pass_tier: resort.pass_tier,
      base_elevation_ft: resort.base_elevation_ft,
      summit_elevation_ft: resort.summit_elevation_ft,
    },
    local_hour: local.hour,
    day_type: dayType,
    snow: serializeSnow(snow),
    operating_summary: {
      avg_displayed_wait_minutes: avgDisplayed,
      avg_predicted_arrival_wait_minutes: avgArrival,
      open_lifts_count: openLifts.length,
      total_lifts_count: lifts.length,
      staffing_alert_count: staffingAlerts.length,
    },
    heatmap: {
      hours: HEATMAP_HOURS,
      lifts: heatmapLifts,
      hour_averages: hourAveragesSummary,
      legend: {
        reference_wait_minutes: UTILIZATION_REFERENCE_WAIT_MINUTES,
        note: 'Utilization compares estimated queue volume with 15 minutes of uphill capacity.',
      },
    },
    staffing_alerts: staffingAlerts,
    grooming_priority: groomingPriority,
    lodge_surge: lodgeSurge,
  };
}
