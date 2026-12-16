import { describe, expect, it } from 'vitest';
import { get, openDatabase, run } from '../../backend/server/lib/db.js';
import { recalculateResortWaitStates } from '../../backend/server/lib/forecast.js';
import { seedDatabase } from '../../backend/server/seed.js';
import {
  buildSnowApiUrl, buildSnowDemandInsights, describeSurface,
  fetchSnowFromApi, getResortCoordinates, getSnowScenarioKey, loadResortSnowSamples, normalizeNwsData,
  normalizeSnowApiResponse, refreshResortSnow, resetSnowProviderCaches, summarizeSnowWaitSamples,
} from '../../backend/server/lib/snow.js';

const RESORT = {
  id: 'alpental',
  name: 'Alpental',
  region: 'Snoqualmie Pass, WA',
  timezone: 'America/Los_Angeles',
  perimeter_polygon: JSON.stringify({
    type: 'Polygon',
    coordinates: [[[-121.436, 47.439], [-121.418, 47.4375], [-121.4085, 47.4495], [-121.4145, 47.456], [-121.432, 47.4545], [-121.436, 47.439]]],
  }),
};

const SAMPLE_IMPERIAL = {
  timezone: 'America/Los_Angeles',
  current_units: { temperature_2m: '°F', snowfall: 'inch', snow_depth: 'ft', wind_speed_10m: 'mp/h', rain: 'inch' },
  current: {
    time: '2026-12-16T10:00', temperature_2m: 24, snowfall: 0.4, snow_depth: 4.5,
    weather_code: 73, wind_speed_10m: 9, wind_gusts_10m: 18, rain: 0,
  },
  hourly_units: { snowfall: 'inch' },
  hourly: {
    time: ['2026-12-15T11:00', '2026-12-15T12:00', '2026-12-16T09:00', '2026-12-16T10:00'],
    snowfall: [0.2, 0.3, 0.5, 0.4],
  },
  daily_units: {
    snowfall_sum: 'inch', snow_depth_max: 'ft', temperature_2m_max: '°F',
    temperature_2m_min: '°F', wind_speed_10m_max: 'mp/h',
  },
  daily: {
    time: ['2026-12-15', '2026-12-16', '2026-12-17'],
    snowfall_sum: [0.5, 1.2, 3.0],
    snow_depth_max: [4.4, 4.5, 4.7],
    temperature_2m_max: [28, 26, 22],
    temperature_2m_min: [18, 16, 12],
    wind_speed_10m_max: [10, 12, 20],
  },
};

const NOW = new Date('2026-12-16T18:00:00.000Z');

describe('snow API normalization', () => {
  it('finds resort coordinates and builds the weather API URL', () => {
    const coords = getResortCoordinates(RESORT);
    expect(coords.lat).toBeCloseTo(47.4473, 3);
    expect(coords.lng).toBeCloseTo(-121.4218, 3);
    const url = buildSnowApiUrl(coords);
    expect(url).toContain('api.open-meteo.com/v1/forecast');
    expect(url).toContain('latitude=47.4473');
    expect(url).toContain('longitude=-121.4218');
    expect(url).toContain('snowfall');
    expect(url).toContain('snow_depth');
    expect(url).toContain('wind_speed_10m');
  });

  it('normalizes imperial API data into a snow report and 3-day forecast', () => {
    const record = normalizeSnowApiResponse(SAMPLE_IMPERIAL, { resort: RESORT, now: NOW });
    expect(record).toMatchObject({
      recorded_date: '2026-12-16',
      new_snow_24h_inches: 1.4,
      base_depth_inches: 54,
      surface_condition: 'Light fresh snow',
      wind_mph: 9,
      demand_multiplier: 1,
      source: 'open-meteo',
      weather_code: 73,
      temperature_f: 24,
      fetched_at: NOW.toISOString(),
    });
    // Past days are saved as real snow history to match with wait reports.
    expect(record.history).toEqual([expect.objectContaining({
      recorded_date: '2026-12-15', new_snow_24h_inches: 0.5, base_depth_inches: 53, source: 'open-meteo',
    })]);
    expect(record.forecast).toEqual([
      { date: '2026-12-16', snowfall_inches: 1.2, base_depth_inches: 54, high_f: 26, low_f: 16, wind_mph_max: 12 },
      { date: '2026-12-17', snowfall_inches: 3, base_depth_inches: 56, high_f: 22, low_f: 12, wind_mph_max: 20 },
    ]);
  });

  it('converts metric API data when the response uses metric units', () => {
    const metric = {
      timezone: 'America/Los_Angeles',
      current_units: { temperature_2m: '°C', snowfall: 'cm', snow_depth: 'm', wind_speed_10m: 'km/h', rain: 'mm' },
      current: {
        time: '2026-12-16T10:00', temperature_2m: 0, snowfall: 1.27, snow_depth: 1.0,
        weather_code: 71, wind_speed_10m: 16.09, wind_gusts_10m: 24.14, rain: 0,
      },
      hourly_units: { snowfall: 'cm' },
      hourly: { time: ['2026-12-16T09:00', '2026-12-16T10:00'], snowfall: [2.54, 2.54] },
      daily_units: { snowfall_sum: 'cm', snow_depth_max: 'm', temperature_2m_max: '°C', temperature_2m_min: '°C', wind_speed_10m_max: 'km/h' },
      daily: {
        time: ['2026-12-16'], snowfall_sum: [5.08], snow_depth_max: [1.0],
        temperature_2m_max: [0], temperature_2m_min: [-5], wind_speed_10m_max: [16.09],
      },
    };
    const record = normalizeSnowApiResponse(metric, { resort: RESORT, now: NOW });
    expect(record.new_snow_24h_inches).toBe(2);
    expect(record.base_depth_inches).toBe(39);
    expect(record.wind_mph).toBe(10);
    expect(record.temperature_f).toBe(32);
    expect(record.surface_condition).toBe('Powder over packed base');
    expect(record.demand_multiplier).toBe(1);
    expect(record.forecast[0]).toMatchObject({ snowfall_inches: 2, base_depth_inches: 39, high_f: 32, low_f: 23, wind_mph_max: 10 });
  });

  it('rejects API error payloads', () => {
    expect(() => normalizeSnowApiResponse({ error: true, reason: 'bad request' }, { resort: RESORT, now: NOW })).toThrow(/bad request/);
    expect(() => normalizeSnowApiResponse(null, { resort: RESORT, now: NOW })).toThrow(/invalid response/);
  });

  it('fetches through the injected fetch implementation', async () => {
    const requestedUrls = [];
    const fetchImpl = async (url) => {
      requestedUrls.push(url);
      return { ok: true, status: 200, json: async () => SAMPLE_IMPERIAL };
    };
    const record = await fetchSnowFromApi(RESORT, { fetchImpl, now: NOW });
    expect(requestedUrls[0]).toContain('api.open-meteo.com');
    expect(record.source).toBe('open-meteo');
    await expect(fetchSnowFromApi(RESORT, { fetchImpl: async () => ({ ok: false, status: 503 }), now: NOW })).rejects.toThrow(/HTTP 503/);
  });
});

const NWS_GRID = {
  properties: {
    snowfallAmount: {
      uom: 'wmoUnit:mm',
      values: [
        { validTime: '2026-12-15T18:00:00+00:00/PT6H', value: 25.4 },
        { validTime: '2026-12-16T00:00:00+00:00/PT6H', value: 50.8 },
        { validTime: '2026-12-16T06:00:00+00:00/PT6H', value: 12.7 },
        { validTime: '2026-12-16T12:00:00+00:00/PT6H', value: 0 },
        { validTime: '2026-12-16T18:00:00+00:00/PT6H', value: 25.4 },
        { validTime: '2026-12-17T00:00:00+00:00/PT6H', value: 50.8 },
        { validTime: '2026-12-17T06:00:00+00:00/PT6H', value: 0 },
        { validTime: '2026-12-17T12:00:00+00:00/PT6H', value: 0 },
        { validTime: '2026-12-18T00:00:00+00:00/PT6H', value: 76.2 },
      ],
    },
    temperature: { uom: 'wmoUnit:degC', values: [{ validTime: '2026-12-16T12:00:00+00:00/PT12H', value: -4 }] },
    windSpeed: { uom: 'wmoUnit:km_h-1', values: [{ validTime: '2026-12-16T12:00:00+00:00/PT12H', value: 16.09 }] },
    windGust: { uom: 'wmoUnit:km_h-1', values: [{ validTime: '2026-12-16T12:00:00+00:00/PT12H', value: 32.18 }] },
    weather: {
      values: [
        { validTime: '2026-12-16T12:00:00+00:00/PT12H', value: [{ weather: 'snow', coverage: 'definite', intensity: 'moderate' }] },
      ],
    },
  },
};

const NWS_FORECAST = {
  properties: {
    periods: [
      { name: 'Today', isDaytime: true, startTime: '2026-12-16T10:00:00-08:00', temperature: 28, temperatureUnit: 'F', windSpeed: '3 to 12 mph' },
      { name: 'Tonight', isDaytime: false, startTime: '2026-12-16T18:00:00-08:00', temperature: 18, temperatureUnit: 'F', windSpeed: '5 to 15 mph' },
      { name: 'Thursday', isDaytime: true, startTime: '2026-12-17T06:00:00-08:00', temperature: 25, temperatureUnit: 'F', windSpeed: '4 mph' },
      { name: 'Thursday Night', isDaytime: false, startTime: '2026-12-17T18:00:00-08:00', temperature: 14, temperatureUnit: 'F', windSpeed: '6 mph' },
    ],
  },
};

describe('National Weather Service and SNOTEL fallback', () => {
  it('normalizes NWS gridpoint data, daily forecast, and SNOTEL base depth', () => {
    const record = normalizeNwsData({
      grid: NWS_GRID,
      forecast: NWS_FORECAST,
      snotel: { depth_inches: 36, station_triplet: '672:WA:SNTL', station_name: 'Olallie Meadows' },
      resort: RESORT,
      now: NOW,
    });
    expect(record).toMatchObject({
      recorded_date: '2026-12-16',
      new_snow_24h_inches: 3.5,
      base_depth_inches: 36,
      surface_condition: 'Powder over packed base',
      wind_mph: 10,
      demand_multiplier: 1,
      source: 'nws',
      weather_code: 71,
      temperature_f: 24.8,
      wind_gust_mph: 20,
      fetched_at: NOW.toISOString(),
    });
    expect(record.forecast).toEqual([
      { date: '2026-12-16', snowfall_inches: 3, base_depth_inches: 36, high_f: 28, low_f: 18, wind_mph_max: 15 },
      { date: '2026-12-17', snowfall_inches: 3, base_depth_inches: 36, high_f: 25, low_f: 14, wind_mph_max: 6 },
      { date: '2026-12-18', snowfall_inches: 0, base_depth_inches: 36, high_f: null, low_f: null, wind_mph_max: 0 },
    ]);
  });

  it('falls back to NWS and SNOTEL when Open-Meteo is rate limited', async () => {
    resetSnowProviderCaches();
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      if (url.includes('api.open-meteo.com')) return { ok: false, status: 429, json: async () => ({}) };
      if (url.includes('/points/')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            properties: {
              gridId: 'SEW', gridX: 152, gridY: 55, timeZone: 'America/Los_Angeles',
              forecast: 'https://api.weather.gov/gridpoints/SEW/152,55/forecast',
            },
          }),
        };
      }
      if (url.endsWith('/gridpoints/SEW/152,55/forecast')) return { ok: true, status: 200, json: async () => NWS_FORECAST };
      if (url.endsWith('/gridpoints/SEW/152,55')) return { ok: true, status: 200, json: async () => NWS_GRID };
      if (url.includes('awdbRestApi') && url.includes('/stations')) {
        return {
          ok: true, status: 200,
          json: async () => [
            { stationTriplet: '672:WA:SNTL', name: 'Olallie Meadows', latitude: 47.37406, longitude: -121.44213, elevation: 4010 },
            { stationTriplet: '999:OR:SNTL', name: 'Far Away', latitude: 44.0, longitude: -121.0, elevation: 5000 },
          ],
        };
      }
      if (url.includes('awdbRestApi') && url.includes('/data')) {
        return {
          ok: true, status: 200,
          json: async () => [
            {
              stationTriplet: '672:WA:SNTL',
              data: [
                {
                  stationElement: { elementCode: 'SNWD' },
                  values: [
                    { date: '2026-12-15 23:00', value: 35 },
                    { date: '2026-12-16 00:00', value: 36 },
                  ],
                },
              ],
            },
          ],
        };
      }
      throw new Error(`Unexpected URL ${url}`);
    };
    const record = await fetchSnowFromApi(RESORT, { fetchImpl, now: NOW });
    expect(urls[0]).toContain('api.open-meteo.com');
    expect(urls.some((url) => url.includes('api.weather.gov/points/'))).toBe(true);
    expect(urls.some((url) => url.includes('stationTriplets=672%3AWA%3ASNTL'))).toBe(true);
    expect(record.source).toBe('nws');
    expect(record.base_depth_inches).toBe(36);
    expect(record.new_snow_24h_inches).toBe(3.5);
    expect(record.surface_condition).toBe('Powder over packed base');
  });

  it('keeps the previous base depth when SNOTEL is unavailable', async () => {
    resetSnowProviderCaches();
    const fetchImpl = async (url) => {
      if (url.includes('api.open-meteo.com')) return { ok: false, status: 429, json: async () => ({}) };
      if (url.includes('/points/')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            properties: { gridId: 'SEW', gridX: 152, gridY: 55, timeZone: 'America/Los_Angeles', forecast: 'https://api.weather.gov/gridpoints/SEW/152,55/forecast' },
          }),
        };
      }
      if (url.endsWith('/forecast')) return { ok: true, status: 200, json: async () => NWS_FORECAST };
      if (url.endsWith('/gridpoints/SEW/152,55')) return { ok: true, status: 200, json: async () => NWS_GRID };
      return { ok: false, status: 503, json: async () => ({}) };
    };
    const record = await fetchSnowFromApi(RESORT, { fetchImpl, now: NOW, fallbackBaseDepth: 50 });
    expect(record.source).toBe('nws');
    expect(record.base_depth_inches).toBe(50);
  });
});

describe('snow conditions and demand multipliers', () => {
  it('describes surface conditions from weather, snow, wind, and temperature', () => {
    expect(describeSurface({ weatherCode: 61, newSnow24h: 0, baseDepth: 40, tempF: 34, windMph: 5, rain: 0.2 })).toBe('Wet snow and rain');
    expect(describeSurface({ weatherCode: 73, newSnow24h: 7, baseDepth: 40, tempF: 22, windMph: 5 })).toBe('Fresh powder');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 3, baseDepth: 40, tempF: 25, windMph: 5 })).toBe('Powder over packed base');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 1, baseDepth: 40, tempF: 25, windMph: 5 })).toBe('Light fresh snow');
    expect(describeSurface({ weatherCode: 71, newSnow24h: 0, baseDepth: 40, tempF: 25, windMph: 5 })).toBe('Light snow');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 0, baseDepth: 40, tempF: 25, windMph: 28 })).toBe('Wind-packed snow');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 0, baseDepth: 4, tempF: 25, windMph: 5 })).toBe('Thin cover');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 0, baseDepth: 40, tempF: 46, windMph: 5 })).toBe('Soft spring snow');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 0, baseDepth: 40, tempF: 20, windMph: 5 })).toBe('Cold packed powder');
    expect(describeSurface({ weatherCode: 3, newSnow24h: 0, baseDepth: 40, tempF: 30, windMph: 5 })).toBe('Packed powder');
  });

  it('measures snow multipliers from real wait reports instead of fixed estimates', () => {
    const sample = (scenario_key, wait_minutes) => ({ scenario_key, wait_minutes });
    // With no reports there is no snow effect.
    const empty = summarizeSnowWaitSamples([], { currentKey: 'powder' });
    expect(empty.basis).toBe('none');
    expect(empty.current.basis).toBe('none');
    expect(empty.demand_multiplier).toBe(1);
    expect(empty.powder_multiplier).toBe(1);

    // Dry median is 6 min. Powder median is 9 min (3 reports each) → 1.5.
    const dry = [sample('none', 5), sample('none', 6), sample('none', 7)];
    const powder = [sample('powder', 8), sample('powder', 9), sample('powder', 10)];
    const measured = summarizeSnowWaitSamples([...dry, ...powder], { currentKey: 'powder' });
    expect(measured.total_samples).toBe(6);
    expect(measured.current.basis).toBe('measured');
    expect(measured.current.multiplier).toBe(1.5);
    expect(measured.powder_multiplier).toBe(1.5);
    expect(measured.demand_multiplier).toBe(1);
    expect(measured.current.avg_wait_minutes).toBe(9);

    // A band with too few reports stays unmeasured.
    const thin = summarizeSnowWaitSamples([...dry, sample('powder', 9)], { currentKey: 'powder' });
    expect(thin.current.basis).toBe('none');
    expect(thin.powder_multiplier).toBe(1);

    // Non-powder snow uses the demand multiplier for the current band.
    const lightSamples = [...dry, sample('light', 7.5), sample('light', 7.5), sample('light', 7.5)];
    const light = summarizeSnowWaitSamples(lightSamples, { currentKey: 'light' });
    expect(light.current.multiplier).toBe(1.25);
    expect(light.demand_multiplier).toBe(1.25);
    expect(light.powder_multiplier).toBe(1);
  });

  it('maps snow reports to graph scenarios', () => {
    expect(getSnowScenarioKey({ new_snow_24h_inches: 8, surface_condition: 'Fresh powder' })).toBe('powder');
    expect(getSnowScenarioKey({ new_snow_24h_inches: 3, surface_condition: 'Powder over packed base' })).toBe('fresh');
    expect(getSnowScenarioKey({ new_snow_24h_inches: 1, surface_condition: 'Light fresh snow' })).toBe('light');
    expect(getSnowScenarioKey({ new_snow_24h_inches: 0, surface_condition: 'Packed powder' })).toBe('none');
    expect(getSnowScenarioKey({ new_snow_24h_inches: 0, surface_condition: 'Wet snow and rain' })).toBe('rain');
    expect(getSnowScenarioKey(null)).toBe('none');
  });
});

describe('admin snow demand insights', () => {
  const snow = {
    new_snow_24h_inches: 7,
    base_depth_inches: 58,
    surface_condition: 'Fresh powder',
    wind_mph: 8,
    demand_multiplier: 1,
    source: 'open-meteo',
    fetched_at: NOW.toISOString(),
    forecast_json: JSON.stringify([{ date: '2026-12-16', snowfall_inches: 2 }, { date: '2026-12-17', snowfall_inches: 4 }]),
  };
  const sample = (weekday, scenario_key, wait_minutes) => ({ weekday, scenario_key, wait_minutes });

  it('builds average waits by weekday and snow condition from real wait reports', () => {
    // 2026-12-16 10:00 in Los Angeles is a Wednesday (weekday 3).
    const samples = [
      sample(3, 'none', 5), sample(3, 'none', 7), sample(3, 'powder', 9),
      sample(6, 'none', 4), sample(6, 'rain', 2),
    ];
    const insight = buildSnowDemandInsights({ resort: RESORT, snow, samples, now: NOW });
    expect(insight.total_samples).toBe(5);
    expect(insight.basis).toBe('none'); // only one powder report, so no measured multiplier yet
    expect(insight.days).toHaveLength(7);
    expect(insight.days.map((d) => d.short)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const wednesday = insight.days.find((d) => d.short === 'Wed');
    expect(wednesday.is_today).toBe(true);
    expect(wednesday.typical_wait_minutes).toBe(6);
    expect(wednesday.scenarios.none).toMatchObject({ avg_wait_minutes: 6, samples: 2 });
    expect(wednesday.scenarios.powder).toMatchObject({ avg_wait_minutes: 9, samples: 1, change_pct: 50 });
    expect(wednesday.scenarios.rain).toMatchObject({ avg_wait_minutes: null, samples: 0, change_pct: null });
    const saturday = insight.days.find((d) => d.short === 'Sat');
    expect(saturday.typical_wait_minutes).toBe(4);
    expect(saturday.scenarios.rain).toMatchObject({ avg_wait_minutes: 2, samples: 1, change_pct: -50 });
    expect(insight.current).toMatchObject({
      scenario_key: 'powder', scenario_label: 'Fresh powder (6+ in)', day: 'Wednesday',
      avg_wait_minutes: 9, samples: 1, today_avg_wait_minutes: 9, today_samples: 1, basis: 'none',
    });
    expect(insight.current.change_pct).toBeNull();
    expect(insight.forecast).toHaveLength(2);
    expect(insight.snow.source).toBe('open-meteo');
  });

  it('reports a measured snow multiplier and percent change with enough reports', () => {
    const samples = [
      sample(3, 'none', 5), sample(3, 'none', 6), sample(3, 'none', 7),
      sample(3, 'powder', 8), sample(3, 'powder', 9), sample(3, 'powder', 10),
    ];
    const insight = buildSnowDemandInsights({ resort: RESORT, snow, samples, now: NOW });
    expect(insight.basis).toBe('measured');
    expect(insight.current).toMatchObject({ basis: 'measured', multiplier: 1.5, avg_wait_minutes: 9, samples: 3, change_pct: 50 });
    expect(insight.bands.powder).toMatchObject({ samples: 3, multiplier: 1.5, basis: 'measured' });
    expect(insight.bands.none).toMatchObject({ samples: 3, multiplier: null, basis: 'none' });
  });

  it('handles missing snow data and missing reports without crashing', () => {
    const insight = buildSnowDemandInsights({ resort: RESORT, snow: null, samples: [], now: NOW });
    expect(insight.current.scenario_key).toBe('none');
    expect(insight.current.change_pct).toBeNull();
    expect(insight.current.avg_wait_minutes).toBeNull();
    expect(insight.total_samples).toBe(0);
    expect(insight.snow.surface_condition).toBe('No report');
    expect(insight.forecast).toEqual([]);
    expect(insight.days.every((d) => d.typical_wait_minutes === null)).toBe(true);
  });
});

describe('snow refresh persistence', () => {
  it('stores API snow data, recalculates lift predictions, skips fresh data, and keeps the last report on failure', async () => {
    const db = await openDatabase({ filename: ':memory:' });
    await seedDatabase(db);
    const resortRow = await get(db, 'SELECT * FROM resorts WHERE id = ?', 'alpental');
    const now = new Date();
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
    const today = fmt.format(now);
    const payload = {
      ...SAMPLE_IMPERIAL,
      current: { ...SAMPLE_IMPERIAL.current, time: `${today}T10:00` },
      hourly: { ...SAMPLE_IMPERIAL.hourly, time: [`${today}T09:00`, `${today}T10:00`], snowfall: [0.5, 0.5] },
      daily: { ...SAMPLE_IMPERIAL.daily, time: [today] },
    };
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: true, status: 200, json: async () => payload }; };

    const first = await refreshResortSnow(db, resortRow, { fetchImpl, now, force: true });
    expect(first.updated).toBe(true);
    expect(first.snow.source).toBe('open-meteo');
    expect(first.snow.new_snow_24h_inches).toBe(1);
    expect(first.snow.surface_condition).toBe('Light fresh snow');
    expect(calls).toBe(1);

    // With no rider wait reports there is no measured snow effect yet.
    const state = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'st-bernard'");
    expect(state.snow_multiplier).toBe(1);
    expect(state.snow_basis).toBe('none');
    expect(state.snow_samples).toBe(0);
    expect(state.forecast_wait_minutes).toBe(state.forecast_without_snow_minutes);
    expect(state.snow_impact_minutes).toBe(0);

    // Fresh API data is reused inside the refresh window unless forced.
    const skipped = await refreshResortSnow(db, resortRow, { fetchImpl, now: new Date(now.getTime() + 60_000) });
    expect(skipped.updated).toBe(false);
    expect(skipped.skipped).toBe(true);
    expect(calls).toBe(1);

    // A failed refresh keeps the last saved API report.
    const failed = await refreshResortSnow(db, resortRow, { fetchImpl: async () => { throw new Error('network down'); }, now, force: true });
    expect(failed.updated).toBe(false);
    expect(failed.error).toContain('network down');
    expect(failed.snow.source).toBe('open-meteo');
    expect(failed.snow.new_snow_24h_inches).toBe(1);
    await db.close();
  });

  it('uses real rider wait reports from dry and snowy days to set the snow effect', async () => {
    const db = await openDatabase({ filename: ':memory:' });
    await seedDatabase(db);
    const now = new Date('2026-12-16T20:05:00.000Z');
    await run(db, 'DELETE FROM snow_conditions WHERE resort_id = ?', 'alpental');
    const insertSnow = (id, date, inches, surface) => run(
      db,
      'INSERT INTO snow_conditions (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph, demand_multiplier, created_at, source, fetched_at) VALUES (?, ?, ?, ?, 50, ?, 5, 1, ?, ?, ?)',
      id, 'alpental', date, inches, surface, now.toISOString(), 'open-meteo', now.toISOString()
    );
    await insertSnow('snow-dry', '2026-12-15', 0, 'Packed powder');
    await insertSnow('snow-powder', '2026-12-16', 8, 'Fresh powder');
    const insertObservation = (id, at, seconds) => run(
      db,
      'INSERT INTO anonymized_queue_observations (observation_id, lift_id, observed_at_utc, wait_seconds, source, is_offline_backfill) VALUES (?, ?, ?, ?, ?, 0)',
      id, 'st-bernard', at, seconds, 'passive_geofence'
    );
    // Three dry-day reports (5 min) and three powder-day reports (7.5 min) → 1.5.
    for (let i = 0; i < 3; i += 1) {
      await insertObservation(`dry-${i}`, `2026-12-15T19:0${i}:00.000Z`, 300);
      await insertObservation(`powder-${i}`, `2026-12-16T18:0${i}:00.000Z`, 450);
    }

    const samples = await loadResortSnowSamples(db, { id: 'alpental', timezone: 'America/Los_Angeles' }, { now });
    expect(samples).toHaveLength(6);
    expect(samples.filter((item) => item.scenario_key === 'none')).toHaveLength(3);
    expect(samples.filter((item) => item.scenario_key === 'powder')).toHaveLength(3);

    await recalculateResortWaitStates(db, 'alpental', { now });
    const state = await get(db, "SELECT * FROM lift_wait_states WHERE lift_id = 'st-bernard'");
    expect(state.snow_basis).toBe('measured');
    expect(state.snow_samples).toBe(6);
    expect(state.snow_multiplier).toBeCloseTo(1.5, 4);
    expect(state.forecast_wait_minutes).toBeGreaterThan(state.forecast_without_snow_minutes);
    expect(state.snow_impact_minutes).toBeGreaterThan(0);
    await db.close();
  });
});
