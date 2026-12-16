import { all, get, run } from './db.js';
import { recalculateResortWaitStates } from './forecast.js';
import { getLatestSnow, serializeSnow } from './board.js';
import { getLocalParts, nowIso, uuid } from './util.js';

export const SNOW_API_SOURCE = 'open-meteo';
export const SNOW_API_BASE_URL = 'https://api.open-meteo.com/v1/forecast';
export const SNOW_REFRESH_MINUTES = 25;

// Day-of-week demand pattern. 1.00 is a typical weekday.
export const WEEKDAY_FACTORS = Object.freeze([
  { index: 1, day: 'Monday', short: 'Mon', factor: 0.86 },
  { index: 2, day: 'Tuesday', short: 'Tue', factor: 0.84 },
  { index: 3, day: 'Wednesday', short: 'Wed', factor: 0.85 },
  { index: 4, day: 'Thursday', short: 'Thu', factor: 0.88 },
  { index: 5, day: 'Friday', short: 'Fri', factor: 0.98 },
  { index: 6, day: 'Saturday', short: 'Sat', factor: 1.28 },
  { index: 0, day: 'Sunday', short: 'Sun', factor: 1.17 },
]);

// Snow-condition scenarios used by the admin crowd graph.
export const SNOW_SCENARIOS = Object.freeze([
  { key: 'powder', label: 'Fresh powder (6+ in)', short_label: 'Fresh powder', multiplier: 1.32, color: '#0284C7' },
  { key: 'fresh', label: 'Powder (2–6 in)', short_label: 'Powder', multiplier: 1.18, color: '#38BDF8' },
  { key: 'light', label: 'Light snow (under 2 in)', short_label: 'Light snow', multiplier: 1.08, color: '#7DD3FC' },
  { key: 'none', label: 'No new snow', short_label: 'No new snow', multiplier: 1.0, color: '#94A3B8' },
  { key: 'rain', label: 'Rain or ice', short_label: 'Rain or ice', multiplier: 0.82, color: '#F59E0B' },
]);

const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);

function round1(value) {
  return Number((Number(value) || 0).toFixed(1));
}

function round0(value) {
  return Math.round(Number(value) || 0);
}

export function snowToInches(value, unit = 'inch') {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const u = String(unit || 'inch').trim().toLowerCase();
  if (u === 'cm') return n / 2.54;
  if (u === 'mm') return n / 25.4;
  if (u === 'm' || u === 'meter' || u === 'meters') return n * 39.3701;
  if (u === 'ft' || u === 'foot' || u === 'feet') return n * 12;
  return n;
}

export function windToMph(value, unit = 'mp/h') {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const u = String(unit || 'mp/h').trim().toLowerCase();
  if (u === 'km/h' || u === 'kmh') return n * 0.621371;
  if (u === 'm/s' || u === 'ms') return n * 2.23694;
  if (u === 'kn' || u === 'kt' || u === 'knots') return n * 1.15078;
  return n;
}

export function temperatureToF(value, unit = '°F') {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || '').toLowerCase();
  if (u.includes('c') && !u.includes('f')) return round1((n * 9) / 5 + 32);
  return round1(n);
}

export function describeSurface({ weatherCode, newSnow24h = 0, baseDepth = 0, tempF = 28, windMph = 0, rain = 0 } = {}) {
  const code = Number(weatherCode);
  if (Number(rain) > 0.01 || RAIN_CODES.has(code)) return 'Wet snow and rain';
  if (newSnow24h >= 6) return 'Fresh powder';
  if (newSnow24h >= 2) return 'Powder over packed base';
  if (newSnow24h >= 0.5) return 'Light fresh snow';
  if (SNOW_CODES.has(code)) return 'Light snow';
  if (windMph >= 25) return 'Wind-packed snow';
  if (baseDepth < 10) return 'Thin cover';
  if (tempF !== null && tempF >= 42) return 'Soft spring snow';
  if (tempF !== null && tempF <= 24) return 'Cold packed powder';
  return 'Packed powder';
}

/**
 * Weather-driven demand factor passed into the forecast engine. The forecast
 * engine also applies each lift's powder-day curve multiplier on 6+ inch days.
 */
export function demandMultiplierForSnow({ newSnow24h = 0, baseDepth = 0, tempF = 28, windMph = 0, surfaceCondition = '', rain = 0, weatherCode = null } = {}) {
  const surface = String(surfaceCondition || '').toLowerCase();
  if (Number(rain) > 0.01 || RAIN_CODES.has(Number(weatherCode)) || surface.includes('rain')) return 0.85;
  if (windMph >= 30) return 0.88;
  if (newSnow24h >= 6) return 1.15;
  if (newSnow24h >= 2) return 1.08;
  if (newSnow24h >= 0.5) return 1.03;
  if (baseDepth < 10) return 0.82;
  if (tempF !== null && tempF >= 45) return 0.95;
  return 1.0;
}

export function getSnowScenarioKey(snow) {
  if (!snow) return 'none';
  const surface = String(snow.surface_condition || '').toLowerCase();
  if (surface.includes('rain') || surface.includes('wet') || surface.includes('ice')) return 'rain';
  const newSnow = Number(snow.new_snow_24h_inches) || 0;
  if (newSnow >= 6) return 'powder';
  if (newSnow >= 2) return 'fresh';
  if (newSnow >= 0.5) return 'light';
  return 'none';
}

export function getResortCoordinates(resort) {
  let polygon = resort?.perimeter_polygon;
  if (typeof polygon === 'string') {
    try { polygon = JSON.parse(polygon); } catch { polygon = null; }
  }
  const geometry = polygon?.type === 'Feature' ? polygon.geometry : polygon;
  const ring = geometry?.coordinates?.[0];
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const points = closed ? ring.slice(0, -1) : ring;
  const lng = points.reduce((sum, point) => sum + Number(point[0]), 0) / points.length;
  const lat = points.reduce((sum, point) => sum + Number(point[1]), 0) / points.length;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export function buildSnowApiUrl({ lat, lng }) {
  const base = process.env.SNOW_API_BASE_URL || SNOW_API_BASE_URL;
  const url = new URL(base);
  url.searchParams.set('latitude', String(Number(lat.toFixed(4))));
  url.searchParams.set('longitude', String(Number(lng.toFixed(4))));
  url.searchParams.set('current', 'temperature_2m,precipitation,rain,snowfall,snow_depth,weather_code,wind_speed_10m,wind_gusts_10m');
  url.searchParams.set('hourly', 'snowfall,snow_depth,wind_speed_10m');
  url.searchParams.set('daily', 'snowfall_sum,snow_depth_max,temperature_2m_max,temperature_2m_min,wind_speed_10m_max');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('past_days', '1');
  url.searchParams.set('forecast_days', '4');
  url.searchParams.set('temperature_unit', 'fahrenheit');
  url.searchParams.set('wind_speed_unit', 'mph');
  url.searchParams.set('precipitation_unit', 'inch');
  return url.toString();
}

function lastIndexAtOrBefore(times, target) {
  for (let i = times.length - 1; i >= 0; i -= 1) {
    if (String(times[i]) <= String(target)) return i;
  }
  return times.length - 1;
}

/**
 * Normalize an Open-Meteo forecast response into a snow report row plus a
 * short daily forecast. Unit conversion is driven by the response unit fields
 * so the parser stays correct if Open-Meteo changes its default units.
 */
export function normalizeSnowApiResponse(data, { resort, now = new Date() } = {}) {
  if (!data || typeof data !== 'object' || data.error) {
    throw new Error(data?.reason || 'The snow data service returned an invalid response.');
  }
  const current = data.current || {};
  const currentUnits = data.current_units || {};
  const hourly = data.hourly || {};
  const hourlyUnits = data.hourly_units || {};
  const daily = data.daily || {};
  const dailyUnits = data.daily_units || {};

  const hourlyTimes = Array.isArray(hourly.time) ? hourly.time : [];
  const currentTime = current.time || hourlyTimes[hourlyTimes.length - 1];
  const currentIndex = hourlyTimes.length > 0 ? lastIndexAtOrBefore(hourlyTimes, currentTime) : -1;
  const snowfallUnit = hourlyUnits.snowfall || currentUnits.snowfall || 'inch';
  let newSnowInches = 0;
  if (currentIndex >= 0 && Array.isArray(hourly.snowfall)) {
    const start = Math.max(0, currentIndex - 23);
    for (let i = start; i <= currentIndex; i += 1) {
      newSnowInches += snowToInches(hourly.snowfall[i], snowfallUnit);
    }
  } else if (current.snowfall !== undefined && current.snowfall !== null) {
    newSnowInches = snowToInches(current.snowfall, currentUnits.snowfall || 'inch') * 24;
  } else if (Array.isArray(daily.snowfall_sum) && daily.snowfall_sum.length > 0) {
    newSnowInches = snowToInches(daily.snowfall_sum[daily.snowfall_sum.length - 1], dailyUnits.snowfall_sum || 'inch');
  }

  const localDate = getLocalParts(resort?.timezone || data.timezone || 'America/Los_Angeles', now).dateString;
  const dailyTimes = Array.isArray(daily.time) ? daily.time : [];
  const todayIndex = dailyTimes.findIndex((date) => String(date) >= localDate);

  let baseDepthInches;
  if (current.snow_depth !== null && current.snow_depth !== undefined) {
    baseDepthInches = snowToInches(current.snow_depth, currentUnits.snow_depth || 'm');
  } else if (todayIndex >= 0 && Array.isArray(daily.snow_depth_max)) {
    baseDepthInches = snowToInches(daily.snow_depth_max[todayIndex], dailyUnits.snow_depth_max || 'm');
  } else {
    baseDepthInches = 0;
  }

  const windMph = windToMph(current.wind_speed_10m ?? 0, currentUnits.wind_speed_10m || 'mp/h');
  const windGustMph = windToMph(current.wind_gusts_10m ?? windMph, currentUnits.wind_gusts_10m || currentUnits.wind_speed_10m || 'mp/h');
  const tempF = temperatureToF(current.temperature_2m, currentUnits.temperature_2m || '°F') ?? 28;
  const rainInches = snowToInches(current.rain ?? 0, currentUnits.rain || 'inch');
  const weatherCode = current.weather_code === null || current.weather_code === undefined ? null : Number(current.weather_code);

  const normalized = {
    newSnow24h: round1(Math.max(0, newSnowInches)),
    baseDepth: Math.max(0, round0(baseDepthInches)),
    tempF,
    windMph: Math.max(0, round0(windMph)),
    windGustMph: Math.max(0, round0(windGustMph)),
    rain: rainInches,
    weatherCode,
  };
  const surfaceCondition = describeSurface(normalized);
  const demandMultiplier = demandMultiplierForSnow({ ...normalized, surfaceCondition });

  const forecast = [];
  for (let i = Math.max(0, todayIndex); i < dailyTimes.length && forecast.length < 3; i += 1) {
    forecast.push({
      date: dailyTimes[i],
      snowfall_inches: round1(Math.max(0, snowToInches(daily.snowfall_sum?.[i], dailyUnits.snowfall_sum || snowfallUnit))),
      base_depth_inches: Math.max(0, round0(snowToInches(daily.snow_depth_max?.[i], dailyUnits.snow_depth_max || 'm'))),
      high_f: temperatureToF(daily.temperature_2m_max?.[i], dailyUnits.temperature_2m_max || '°F'),
      low_f: temperatureToF(daily.temperature_2m_min?.[i], dailyUnits.temperature_2m_min || '°F'),
      wind_mph_max: Math.max(0, round0(windToMph(daily.wind_speed_10m_max?.[i], dailyUnits.wind_speed_10m_max || 'mp/h'))),
    });
  }

  return {
    recorded_date: localDate,
    new_snow_24h_inches: normalized.newSnow24h,
    base_depth_inches: normalized.baseDepth,
    surface_condition: surfaceCondition,
    wind_mph: normalized.windMph,
    demand_multiplier: demandMultiplier,
    source: SNOW_API_SOURCE,
    weather_code: normalized.weatherCode,
    temperature_f: tempF,
    wind_gust_mph: normalized.windGustMph,
    forecast,
    fetched_at: nowIso(now),
  };
}

export async function fetchSnowFromApi(resort, { fetchImpl = globalThis.fetch, now = new Date(), timeoutMs = 9000 } = {}) {
  const coordinates = getResortCoordinates(resort);
  if (!coordinates) throw new Error('Resort coordinates are not available.');
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let data;
  try {
    const response = await fetchImpl(buildSnowApiUrl(coordinates), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Snow data service returned HTTP ${response.status}.`);
    data = await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The snow data service timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return normalizeSnowApiResponse(data, { resort, now });
}

async function upsertSnowReport(db, resortId, record, now) {
  const existing = await get(
    db,
    'SELECT id FROM snow_conditions WHERE resort_id = ? AND recorded_date = ?',
    resortId,
    record.recorded_date
  );
  const forecastJson = JSON.stringify(record.forecast || []);
  if (existing) {
    await run(
      db,
      `UPDATE snow_conditions
       SET new_snow_24h_inches = ?, base_depth_inches = ?, surface_condition = ?, wind_mph = ?, demand_multiplier = ?,
           source = ?, weather_code = ?, temperature_f = ?, forecast_json = ?, fetched_at = ?
       WHERE id = ?`,
      record.new_snow_24h_inches,
      record.base_depth_inches,
      record.surface_condition,
      record.wind_mph,
      record.demand_multiplier,
      record.source,
      record.weather_code,
      record.temperature_f,
      forecastJson,
      record.fetched_at,
      existing.id
    );
    return existing.id;
  }
  const id = uuid();
  await run(
    db,
    `INSERT INTO snow_conditions
      (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph, demand_multiplier, created_at, source, weather_code, temperature_f, forecast_json, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    resortId,
    record.recorded_date,
    record.new_snow_24h_inches,
    record.base_depth_inches,
    record.surface_condition,
    record.wind_mph,
    record.demand_multiplier,
    nowIso(now),
    record.source,
    record.weather_code,
    record.temperature_f,
    forecastJson,
    record.fetched_at
  );
  return id;
}

export async function refreshResortSnow(db, resortRow, { fetchImpl = null, now = new Date(), force = false, minIntervalMinutes = SNOW_REFRESH_MINUTES } = {}) {
  const resort = resortRow?.id ? resortRow : await get(db, 'SELECT * FROM resorts WHERE id = ?', resortRow);
  if (!resort) throw new Error('Resort not found.');
  const latest = await getLatestSnow(db, resort.id);
  if (!force && latest?.source === SNOW_API_SOURCE && latest?.fetched_at) {
    const ageMinutes = (new Date(now).getTime() - new Date(latest.fetched_at).getTime()) / 60_000;
    if (Number.isFinite(ageMinutes) && ageMinutes >= 0 && ageMinutes < minIntervalMinutes) {
      return { updated: false, skipped: true, resort_id: resort.id, snow: serializeSnow(latest) };
    }
  }
  try {
    const record = await fetchSnowFromApi(resort, { fetchImpl: fetchImpl || globalThis.fetch, now });
    await upsertSnowReport(db, resort.id, record, now);
    await recalculateResortWaitStates(db, resort.id, { now });
    return { updated: true, resort_id: resort.id, snow: serializeSnow(await getLatestSnow(db, resort.id)) };
  } catch (error) {
    return {
      updated: false,
      resort_id: resort.id,
      error: error?.message || 'Snow service unavailable.',
      snow: serializeSnow(latest),
    };
  }
}

export async function refreshAllSnowFromApi(db, options = {}) {
  const rows = await all(db, 'SELECT * FROM resorts WHERE is_active = 1 ORDER BY name ASC');
  const results = [];
  for (const row of rows) {
    results.push(await refreshResortSnow(db, row, options));
  }
  return results;
}

let refreshInFlight = null;

/**
 * Background refresh used by public and admin requests. It is skipped in
 * tests and when SNOW_API_DISABLED=true so test runs stay deterministic.
 */
export function triggerSnowRefresh(db, { fetchImpl = null, now = new Date(), force = false } = {}) {
  if (process.env.SNOW_API_DISABLED === 'true' || process.env.NODE_ENV === 'test') return Promise.resolve([]);
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = refreshAllSnowFromApi(db, { fetchImpl: fetchImpl || undefined, now, force })
    .catch((error) => {
      console.error('[vrtiq] snow refresh failed:', error.message);
      return [];
    })
    .finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

/**
 * Build expected-visitor estimates for every weekday under each snow
 * condition. The estimate starts from lift uphill capacity, applies a
 * day-of-week pattern, then applies the snow-condition scenario multiplier.
 */
export function buildSnowDemandInsights({ resort, snow, lifts = [], now = new Date() } = {}) {
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const local = getLocalParts(timezone, now);
  const openLifts = lifts.filter((lift) => lift.status === 'open');
  const capacityLifts = openLifts.length > 0 ? openLifts : lifts;
  const hourlyCapacity = capacityLifts.reduce((sum, lift) => sum + (Number(lift.uphill_capacity_per_hour) || 0), 0);
  const rawTypicalVisitors = (hourlyCapacity * 5.5) / 9;
  const typicalDailyVisitors = Math.max(0, Math.round(rawTypicalVisitors / 10) * 10);
  const serializedSnow = serializeSnow(snow);
  const currentKey = getSnowScenarioKey(snow);
  const currentScenario = SNOW_SCENARIOS.find((scenario) => scenario.key === currentKey) || SNOW_SCENARIOS[3];

  const days = WEEKDAY_FACTORS.map(({ index, day, short, factor }) => {
    const typicalVisitors = Math.round(typicalDailyVisitors * factor);
    const scenarios = {};
    for (const scenario of SNOW_SCENARIOS) {
      scenarios[scenario.key] = {
        expected_visitors: Math.round(typicalDailyVisitors * factor * scenario.multiplier),
        change_pct: Math.round((scenario.multiplier - 1) * 100),
      };
    }
    return {
      weekday_index: index,
      day,
      short,
      factor,
      is_today: index === local.weekday,
      typical_visitors: typicalVisitors,
      scenarios,
    };
  });

  const today = days.find((item) => item.is_today) || days[0];
  const todayExpected = today.scenarios[currentKey].expected_visitors;
  const changePct = Math.round((currentScenario.multiplier - 1) * 100);
  const forecast = (serializedSnow.forecast || []).filter((item) => item.date >= local.dateString).slice(0, 3);

  return {
    resort: {
      id: resort?.id || null,
      name: resort?.name || '',
      region: resort?.region || '',
      timezone,
    },
    generated_at: nowIso(now),
    typical_daily_visitors: typicalDailyVisitors,
    capacity_basis: {
      hourly_uphill_capacity: hourlyCapacity,
      open_lifts_count: openLifts.length,
      total_lifts_count: lifts.length,
    },
    snow: serializedSnow,
    current: {
      scenario_key: currentKey,
      scenario_label: currentScenario.label,
      multiplier: currentScenario.multiplier,
      day: today.day,
      today_visitors: todayExpected,
      typical_visitors: today.typical_visitors,
      change_pct: changePct,
    },
    days,
    conditions: SNOW_SCENARIOS,
    forecast,
  };
}
