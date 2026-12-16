import { all, get, run } from './db.js';
import { recalculateResortWaitStates } from './forecast.js';
import { getLatestSnow, serializeSnow } from './board.js';
import { getLocalParts, nowIso, uuid } from './util.js';

export const SNOW_API_SOURCE = 'open-meteo';
export const SNOW_API_BASE_URL = 'https://api.open-meteo.com/v1/forecast';
export const NWS_API_SOURCE = 'nws';
export const NWS_API_BASE_URL = 'https://api.weather.gov';
export const SNOTEL_API_BASE_URL = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1';
export const NWS_USER_AGENT = 'vrtIQ/2.0 (https://vrtiq.com; dev@vrtiq.app)';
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

export async function fetchOpenMeteoSnowFromApi(resort, { fetchImpl = globalThis.fetch, now = new Date(), timeoutMs = 9000 } = {}) {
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

function parseValidTime(validTime) {
  const [startRaw, durationRaw = 'PT1H'] = String(validTime || '').split('/');
  const start = new Date(startRaw);
  if (Number.isNaN(start.getTime())) return null;
  let hours = 1;
  const dayMatch = /^P(\d+)D$/.exec(durationRaw);
  const timeMatch = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(durationRaw);
  if (dayMatch) hours = Number(dayMatch[1]) * 24;
  else if (timeMatch) hours = Number(timeMatch[1] || 0) + Number(timeMatch[2] || 0) / 60;
  if (!Number.isFinite(hours) || hours <= 0) hours = 1;
  return { start, end: new Date(start.getTime() + hours * 3600_000) };
}

function valueAtTime(values, now) {
  const list = Array.isArray(values) ? values : [];
  const nowMs = new Date(now).getTime();
  let fallback = null;
  for (const entry of list) {
    const interval = parseValidTime(entry?.validTime);
    if (!interval || entry.value === null || entry.value === undefined) continue;
    if (interval.start.getTime() <= nowMs && nowMs < interval.end.getTime()) return Number(entry.value);
    if (interval.start.getTime() <= nowMs) fallback = Number(entry.value);
  }
  if (fallback !== null) return fallback;
  const first = list.find((entry) => entry?.value !== null && entry?.value !== undefined);
  return first ? Number(first.value) : null;
}

function localDateInTimeZone(timezone, date) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(date));
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(date));
  }
}

function addDaysToDateString(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nwsWeatherCode(weatherValues, now) {
  const list = Array.isArray(weatherValues) ? weatherValues : [];
  const nowMs = new Date(now).getTime();
  let current = null;
  for (const entry of list) {
    const interval = parseValidTime(entry?.validTime);
    if (!interval) continue;
    if (interval.start.getTime() <= nowMs && nowMs < interval.end.getTime()) { current = entry.value; break; }
  }
  if (!current) {
    for (const entry of list) {
      const interval = parseValidTime(entry?.validTime);
      if (!interval) continue;
      if (interval.start.getTime() > nowMs && interval.start.getTime() - nowMs <= 12 * 3600_000) { current = entry.value; break; }
    }
  }
  const types = (Array.isArray(current) ? current : []).map((item) => String(item?.weather || '').toLowerCase()).filter(Boolean);
  if (types.some((type) => type.includes('rain') || type.includes('drizzle'))) return 61;
  if (types.some((type) => type.includes('sleet') || type.includes('freezing') || type.includes('ice'))) return 66;
  if (types.some((type) => type.includes('snow'))) return 71;
  return null;
}

function parseWindMph(text) {
  const numbers = String(text || '').match(/\d+/g);
  if (!numbers) return 0;
  return Math.max(...numbers.map(Number));
}

function snowfallUnitLabel(uom) {
  const value = String(uom || 'wmoUnit:mm').toLowerCase();
  if (value.includes('inch') || value.endsWith(':in')) return 'inch';
  if (value.includes('cm')) return 'cm';
  if (value.includes('mm')) return 'mm';
  if (value.endsWith(':m')) return 'm';
  return 'mm';
}

function windUnitLabel(uom) {
  const value = String(uom || 'wmoUnit:km_h-1').toLowerCase();
  if (value.includes('km_h') || value.includes('km/h')) return 'km/h';
  if (value.includes('m_s') || value.includes('m/s')) return 'm/s';
  if (value.includes('kt') || value.includes('knot')) return 'kn';
  return 'mp/h';
}

function temperatureUnitLabel(uom) {
  const value = String(uom || 'wmoUnit:degC').toLowerCase();
  return value.includes('degc') || value.includes('°c') ? '°C' : '°F';
}

/**
 * Normalize National Weather Service gridpoint data, daily forecast periods,
 * and an optional SNOTEL snow depth reading into the same snow report shape
 * used by the Open-Meteo provider.
 */
export function normalizeNwsData({ grid, forecast, snotel = null, resort, now = new Date(), fallbackBaseDepth = 0 } = {}) {
  const props = grid?.properties || {};
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const localDate = getLocalParts(timezone, now).dateString;
  const snowfallValues = Array.isArray(props.snowfallAmount?.values) ? props.snowfallAmount.values : [];
  const snowfallUnit = snowfallUnitLabel(props.snowfallAmount?.uom);
  const windowStart = new Date(new Date(now).getTime() - 24 * 3600_000);
  const windowEnd = new Date(now);

  let newSnowInches = 0;
  for (const entry of snowfallValues) {
    const interval = parseValidTime(entry?.validTime);
    if (!interval || entry.value === null || entry.value === undefined) continue;
    const overlapMs = Math.min(interval.end, windowEnd) - Math.max(interval.start, windowStart);
    if (overlapMs <= 0) continue;
    const totalMs = interval.end.getTime() - interval.start.getTime();
    const fraction = totalMs > 0 ? Math.min(1, overlapMs / totalMs) : 0;
    newSnowInches += snowToInches(entry.value, snowfallUnit) * fraction;
  }

  const tempRaw = valueAtTime(props.temperature?.values, now);
  const tempF = tempRaw === null ? 28 : temperatureToF(tempRaw, temperatureUnitLabel(props.temperature?.uom));
  const windRaw = valueAtTime(props.windSpeed?.values, now);
  const windMph = windRaw === null ? 0 : windToMph(windRaw, windUnitLabel(props.windSpeed?.uom));
  const gustRaw = valueAtTime(props.windGust?.values, now);
  const windGustMph = gustRaw === null ? windMph : windToMph(gustRaw, windUnitLabel(props.windGust?.uom));
  const weatherCode = nwsWeatherCode(props.weather?.values, now);
  const hasSnotelDepth = snotel && Number.isFinite(Number(snotel.depth_inches));
  const baseDepth = Math.max(0, round0(hasSnotelDepth ? Number(snotel.depth_inches) : fallbackBaseDepth));

  const normalized = {
    newSnow24h: round1(Math.max(0, newSnowInches)),
    baseDepth,
    tempF,
    windMph: Math.max(0, round0(windMph)),
    windGustMph: Math.max(0, round0(windGustMph)),
    rain: weatherCode === 61 ? 0.1 : 0,
    weatherCode,
  };
  const surfaceCondition = describeSurface(normalized);
  const demandMultiplier = demandMultiplierForSnow({ ...normalized, surfaceCondition });

  const dayMap = new Map();
  for (const period of forecast?.properties?.periods || []) {
    const date = localDateInTimeZone(timezone, period.startTime);
    if (!date) continue;
    const entry = dayMap.get(date) || { high_f: null, low_f: null, wind_mph_max: 0 };
    const unit = String(period.temperatureUnit || 'F').toUpperCase();
    const temp = unit === 'C' ? temperatureToF(period.temperature, '°C') : round1(period.temperature);
    if (period.isDaytime) entry.high_f = temp;
    else entry.low_f = temp;
    entry.wind_mph_max = Math.max(entry.wind_mph_max, parseWindMph(period.windSpeed));
    dayMap.set(date, entry);
  }

  const forecastDays = [];
  for (let i = 0; i < 3; i += 1) {
    const date = addDaysToDateString(localDate, i);
    let snowfall = 0;
    for (const entry of snowfallValues) {
      const interval = parseValidTime(entry?.validTime);
      if (!interval || entry.value === null || entry.value === undefined) continue;
      if (localDateInTimeZone(timezone, interval.start) === date) {
        snowfall += snowToInches(entry.value, snowfallUnit);
      }
    }
    const day = dayMap.get(date) || {};
    forecastDays.push({
      date,
      snowfall_inches: round1(Math.max(0, snowfall)),
      base_depth_inches: baseDepth,
      high_f: day.high_f ?? null,
      low_f: day.low_f ?? day.high_f ?? null,
      wind_mph_max: Math.max(0, round0(day.wind_mph_max || 0)),
    });
  }

  return {
    recorded_date: localDate,
    new_snow_24h_inches: normalized.newSnow24h,
    base_depth_inches: baseDepth,
    surface_condition: surfaceCondition,
    wind_mph: normalized.windMph,
    demand_multiplier: demandMultiplier,
    source: NWS_API_SOURCE,
    weather_code: weatherCode,
    temperature_f: tempF,
    wind_gust_mph: normalized.windGustMph,
    forecast: forecastDays,
    fetched_at: nowIso(now),
  };
}

let snotelStationsCache = null;
let nwsPointsCache = new Map();

export function resetSnowProviderCaches() {
  snotelStationsCache = null;
  nwsPointsCache = new Map();
}

function haversineKm(a, b) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function fetchJsonWithTimeout(fetchImpl, url, { headers = {}, timeoutMs = 9000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { headers, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('request timed out');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function getNearestSnotelStation(coordinates, { fetchImpl, now, timeoutMs }) {
  const dayMs = 24 * 3600_000;
  const nowMs = new Date(now).getTime();
  if (!snotelStationsCache || nowMs - snotelStationsCache.fetchedAt > dayMs) {
    const base = process.env.SNOTEL_API_BASE_URL || SNOTEL_API_BASE_URL;
    const data = await fetchJsonWithTimeout(
      fetchImpl,
      `${base}/stations?stationTriplets=*:*:SNTL&activeOnly=true`,
      { headers: { Accept: 'application/json' }, timeoutMs }
    );
    const stations = (Array.isArray(data) ? data : [])
      .map((station) => ({
        triplet: station.stationTriplet,
        name: station.name,
        lat: Number(station.latitude),
        lng: Number(station.longitude),
        elevation: Number(station.elevation),
      }))
      .filter((station) => station.triplet && Number.isFinite(station.lat) && Number.isFinite(station.lng));
    snotelStationsCache = { fetchedAt: nowMs, stations };
  }
  let best = null;
  for (const station of snotelStationsCache.stations) {
    const distanceKm = haversineKm(coordinates, station);
    if (!best || distanceKm < best.distanceKm) best = { ...station, distanceKm };
  }
  if (!best || best.distanceKm > 150) return null;
  return best;
}

async function fetchSnotelBaseDepth(coordinates, { fetchImpl, now, timeoutMs, timezone }) {
  const station = await getNearestSnotelStation(coordinates, { fetchImpl, now, timeoutMs });
  if (!station) return null;
  const base = process.env.SNOTEL_API_BASE_URL || SNOTEL_API_BASE_URL;
  const today = localDateInTimeZone(timezone, now);
  const begin = addDaysToDateString(today, -2);
  const url = `${base}/data?stationTriplets=${encodeURIComponent(station.triplet)}&elements=SNWD&duration=HOURLY&beginDate=${begin}&endDate=${today}&returnFlags=false`;
  const data = await fetchJsonWithTimeout(fetchImpl, url, { headers: { Accept: 'application/json' }, timeoutMs });
  let latest = null;
  for (const stationData of Array.isArray(data) ? data : []) {
    for (const element of stationData.data || []) {
      if (element?.stationElement?.elementCode !== 'SNWD') continue;
      for (const value of element.values || []) {
        if (!value || value.value === null || value.value === undefined || !Number.isFinite(Number(value.value))) continue;
        if (!latest || String(value.date) >= String(latest.date)) latest = value;
      }
    }
  }
  if (!latest) return null;
  return {
    depth_inches: Number(latest.value),
    station_triplet: station.triplet,
    station_name: station.name,
    observed_at: latest.date,
  };
}

export async function fetchNwsSnowFromApi(resort, { fetchImpl = globalThis.fetch, now = new Date(), timeoutMs = 9000, fallbackBaseDepth = 0 } = {}) {
  const coordinates = getResortCoordinates(resort);
  if (!coordinates) throw new Error('Resort coordinates are not available.');
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available.');
  const headers = {
    'User-Agent': process.env.NWS_USER_AGENT || NWS_USER_AGENT,
    Accept: 'application/geo+json',
  };
  const base = process.env.NWS_API_BASE_URL || NWS_API_BASE_URL;
  const key = `${coordinates.lat.toFixed(3)},${coordinates.lng.toFixed(3)}`;
  const nowMs = new Date(now).getTime();
  let point = nwsPointsCache.get(key);
  if (!point || nowMs - point.fetchedAt > 7 * 24 * 3600_000) {
    const points = await fetchJsonWithTimeout(
      fetchImpl,
      `${base}/points/${coordinates.lat.toFixed(4)},${coordinates.lng.toFixed(4)}`,
      { headers, timeoutMs }
    );
    const properties = points?.properties;
    if (!properties?.gridId) throw new Error('Weather service did not return a forecast grid.');
    point = {
      gridId: properties.gridId,
      gridX: properties.gridX,
      gridY: properties.gridY,
      forecastUrl: properties.forecast,
      timeZone: properties.timeZone,
      fetchedAt: nowMs,
    };
    nwsPointsCache.set(key, point);
  }
  const gridUrl = `${base}/gridpoints/${point.gridId}/${point.gridX},${point.gridY}`;
  const forecastUrl = point.forecastUrl || `${gridUrl}/forecast`;
  const [grid, forecast, snotel] = await Promise.all([
    fetchJsonWithTimeout(fetchImpl, gridUrl, { headers, timeoutMs }),
    fetchJsonWithTimeout(fetchImpl, forecastUrl, { headers, timeoutMs }),
    fetchSnotelBaseDepth(coordinates, {
      fetchImpl,
      now,
      timeoutMs,
      timezone: resort?.timezone || point.timeZone || 'America/Los_Angeles',
    }).catch(() => null),
  ]);
  return normalizeNwsData({ grid, forecast, snotel, resort, now, fallbackBaseDepth });
}

/**
 * Fetch snow data for a resort. Open-Meteo is tried first because it includes
 * snow depth in one request. If it is unavailable or rate limited (common on
 * shared cloud IPs), fall back to the National Weather Service plus the
 * nearest NRCS SNOTEL station for base depth.
 */
export async function fetchSnowFromApi(resort, { fetchImpl = globalThis.fetch, now = new Date(), timeoutMs = 9000, fallbackBaseDepth = 0 } = {}) {
  const coordinates = getResortCoordinates(resort);
  if (!coordinates) throw new Error('Resort coordinates are not available.');
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available.');
  let primaryError = null;
  try {
    return await fetchOpenMeteoSnowFromApi(resort, { fetchImpl, now, timeoutMs });
  } catch (error) {
    primaryError = error;
  }
  try {
    return await fetchNwsSnowFromApi(resort, { fetchImpl, now, timeoutMs, fallbackBaseDepth });
  } catch (fallbackError) {
    throw new Error(`${primaryError?.message || 'Weather service unavailable.'} Fallback: ${fallbackError?.message || 'unavailable.'}`);
  }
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
  if (!force && latest?.source && latest.source !== 'seed' && latest?.fetched_at) {
    const ageMinutes = (new Date(now).getTime() - new Date(latest.fetched_at).getTime()) / 60_000;
    if (Number.isFinite(ageMinutes) && ageMinutes >= 0 && ageMinutes < minIntervalMinutes) {
      return { updated: false, skipped: true, resort_id: resort.id, snow: serializeSnow(latest) };
    }
  }
  try {
    const record = await fetchSnowFromApi(resort, {
      fetchImpl: fetchImpl || globalThis.fetch,
      now,
      fallbackBaseDepth: latest?.base_depth_inches ?? 0,
    });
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
