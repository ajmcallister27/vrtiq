import { describe, expect, it } from 'vitest';
import {
  buildReportPalApiUrl,
  extractReportPalResortCode,
  normalizeAreaKey,
  normalizeRunDifficulty,
  normalizeRunStatus,
  parseReportPalRuns,
  terrainValuesForRuns,
} from '../../backend/server/lib/runs.js';

function samplePayload() {
  return {
    updated: '2026-12-18T08:00:00Z',
    trailsUpdated: '2026-12-18T07:45:00Z',
    facilities: {
      areas: {
        area: [
          {
            name: 'Alpental',
            trails: {
              trail: [
                {
                  name: 'Adrenaline', status: 'Open', difficulty: 'expert', difficultyIcon: 'expert',
                  groomed: true, nightStatus: 'Open', snowMaking: false, uphill: null, type: 'Backcountry',
                  length: '1200 ft', comment: 'Steep chute', featureIcons: ['groomed', 'lighting'],
                  statusIcon: 'open', area: null, id: null,
                },
                {
                  name: 'Gala', status: 'Closed', difficulty: 'intermediate', difficultyIcon: 'intermediate',
                  groomed: false, nightStatus: 'Closed', snowMaking: null, uphill: null, type: null,
                  length: null, comment: null, featureIcons: null, area: 'West', id: null,
                },
              ],
            },
            nonDesignatedTrails: {
              trail: [{ name: 'Powder Bowl', status: 'Closed', difficulty: null, difficultyIcon: null, groomed: null }],
            },
            freestyleTerrain: {
              parks: {
                park: [{
                  name: 'Central Park', status: 'Open', difficulty: null, difficultyIcon: 'terrain-park',
                  jibsOpen: 'Yes', jumpsOpen: 'No', snowFeaturesOpen: true, size: 'Large', featureIcons: null,
                }],
              },
              pipes: {
                pipe: [{ name: 'Halfpipe', status: 'Open', difficulty: null, difficultyIcon: 'terrain-park' }],
              },
            },
            gates: {
              gate: [{ name: 'Brownie Bowl Gate', status: 'Closed', difficulty: 'Gate' }],
            },
          },
          {
            name: 'Summit West',
            trails: { trail: [{ name: 'Big Bill', status: 'Closed', difficulty: 'advanced' }] },
          },
        ],
      },
    },
  };
}

describe('resort runs scraper helpers', () => {
  it('normalizes status, difficulty, and area names', () => {
    expect(normalizeRunStatus('Open')).toBe('open');
    expect(normalizeRunStatus('Wind Hold')).toBe('wind_hold');
    expect(normalizeRunStatus('')).toBe('unknown');
    expect(normalizeRunDifficulty('novice')).toEqual({ difficulty: 'green', difficulty_label: 'Beginner' });
    expect(normalizeRunDifficulty('intermediate')).toEqual({ difficulty: 'blue', difficulty_label: 'Intermediate' });
    expect(normalizeRunDifficulty('advanced')).toEqual({ difficulty: 'black', difficulty_label: 'Advanced' });
    expect(normalizeRunDifficulty('expert')).toEqual({ difficulty: 'double_black', difficulty_label: 'Expert' });
    expect(normalizeRunDifficulty(null, 'terrain-park')).toEqual({ difficulty: 'terrain_park', difficulty_label: 'Terrain park' });
    expect(normalizeAreaKey('Summit at Snoqualmie-West')).toBe('summit west');
    expect(normalizeAreaKey('snoqualmie central')).toBe('summit central');
    expect(normalizeAreaKey('Alpental')).toBe('alpental');
  });

  it('reads the resort report code from a page and builds the report URL', () => {
    const html = '<html><head><meta content="ss" name="resortCode"></head></html>';
    expect(extractReportPalResortCode(html)).toBe('ss');
    expect(extractReportPalResortCode('<meta name="resortCode" content="abc">')).toBe('abc');
    expect(extractReportPalResortCode('<script>{"resortPalQueryParams":{"resortName":"ss"}}</script>')).toBe('ss');
    expect(extractReportPalResortCode('<html></html>')).toBeNull();
    expect(buildReportPalApiUrl('https://summitatsnoqualmie.com/alpental/mountain-report', html))
      .toBe('https://summitatsnoqualmie.com/api/reportpal?resortName=ss&useReportPal=true');
    expect(() => buildReportPalApiUrl('https://summitatsnoqualmie.com/mountain-report', '<html></html>'))
      .toThrow(/resort report code/i);
  });

  it('parses every run in one area with all published fields', () => {
    const parsed = parseReportPalRuns(samplePayload(), { areaName: 'Alpental' });
    expect(parsed.area).toBe('Alpental');
    expect(parsed.updated_at).toBe('2026-12-18T07:45:00Z');
    expect(parsed.runs.map((run) => run.name)).toEqual(['Adrenaline', 'Gala', 'Powder Bowl', 'Central Park', 'Halfpipe']);

    const adrenaline = parsed.runs.find((run) => run.name === 'Adrenaline');
    expect(adrenaline).toMatchObject({
      kind: 'trail',
      status: 'open',
      difficulty: 'double_black',
      difficulty_label: 'Expert',
      groomed: true,
      night_status: 'Open',
      snow_making: 'No',
      uphill: null,
      run_type: 'Backcountry',
      length: '1200 ft',
      comment: 'Steep chute',
      features: ['groomed', 'lighting'],
      area_name: 'Alpental',
      source_updated_at: '2026-12-18T07:45:00Z',
      details: { statusIcon: 'open', source_difficulty: 'expert' },
    });

    const gala = parsed.runs.find((run) => run.name === 'Gala');
    expect(gala).toMatchObject({ status: 'closed', difficulty: 'blue', groomed: false, night_status: 'Closed', snow_making: null });
    expect(gala.details).toEqual({ area: 'West', source_difficulty: 'intermediate' });

    const park = parsed.runs.find((run) => run.name === 'Central Park');
    expect(park).toMatchObject({
      kind: 'terrain_park', status: 'open', difficulty: 'terrain_park', difficulty_label: 'Terrain park',
      details: { jibsOpen: 'Yes', jumpsOpen: 'No', snowFeaturesOpen: true, size: 'Large' },
    });
    expect(parsed.runs.find((run) => run.name === 'Powder Bowl')).toMatchObject({ kind: 'non_designated_trail', status: 'closed' });
    expect(parsed.runs.some((run) => run.name === 'Brownie Bowl Gate')).toBe(false);
  });

  it('accepts resort-style area names and rejects missing areas', () => {
    const parsed = parseReportPalRuns(samplePayload(), { areaName: 'Summit at Snoqualmie-West' });
    expect(parsed.area).toBe('Summit West');
    expect(parsed.runs.map((run) => run.name)).toEqual(['Big Bill']);
    expect(() => parseReportPalRuns(samplePayload(), { areaName: 'Nowhere' }))
      .toThrow(/Runs area 'Nowhere' was not found.*Alpental, Summit West/);
  });
});

describe('lift terrain from served runs', () => {
  it('includes terrain park runs and keeps display order', () => {
    const runs = [
      { kind: 'trail', difficulty: 'double_black' },
      { kind: 'trail', difficulty: 'green' },
      { kind: 'terrain_park', difficulty: 'terrain_park' },
      { kind: 'pipe', difficulty: null },
      { kind: 'trail', difficulty: null },
    ];
    expect(terrainValuesForRuns(runs)).toEqual(['green', 'double_black', 'terrain_park']);
  });
});
