import { describe, expect, it } from 'vitest';
import {
  LIFT_RUN_MAP,
  matchExistingLift,
  normalizeLiftName,
  normalizeRunName,
  servedLiftKeysForRun,
} from '../../backend/server/lib/liftRuns.js';
import { normalizeReportLiftType, parseReportPalLifts } from '../../backend/server/lib/runs.js';
import { LIFT_FACTS, getLiftFacts } from '../../backend/server/lib/liftFacts.js';

const LIVE_RUNS = {
  alpental: [
    'Adrenaline', 'Cascade Traverse', "Debbie's Gold", 'Dom', 'Edelweiss Bowl', 'Edelweiss Valley',
    'Eisfallen', 'Gala', 'Gunmount', "Ingrid's Inspiration", 'Kante', 'Lower International', 'Meister',
    'Poma', 'Rollen', 'Schluct', 'Sessel', 'Snake Dance', 'St. Bernard', 'Strawberry', 'The Fan',
    'Upper International', 'Breakover', 'Felsen', 'Powder Bowl', 'Shot Six Gate',
  ],
  'summit west': [
    '360 Bowl', 'Beaver Lake', 'Big Bill', 'Canyon Road', 'Dodge Ridge', 'Easy Rider', 'Freeriders',
    "Julie's", 'Little Thunder', 'Lower Thunderbird', 'Lower Wildside', 'Monster Alley', 'Racers Row',
    'Rodeo', 'Thunderbird', 'Thunderbolt', 'Upper Wildside', 'West to Central Lower', 'West to Central Upper',
  ],
  'summit central': [
    'Alpine', 'Bonanza Face', 'Broadway', 'Central to East', 'Central to West Upper', 'Freefall', 'Gallery',
    'Golden Nugget', 'Hog Wild', 'Holiday', 'Inspiration', 'Lower Outback', 'Mountaineers', 'Nose Dive',
    'Parachute', 'Pigs In Space', 'Revenge', 'Rip Cord', 'Short Cut', 'Show Off', 'Silver Fir Face',
    'Silver Fir -Lower', 'Silver Nugget', 'Sluice Box', 'Sunrise', "Tanner's Pass", 'Top Traverse',
    'Triple 60', 'Triple 60 Face', 'Upper Outback', 'Wayback', 'Wildcat',
  ],
  'summit east': [
    'Blowdown', 'Chikamin', 'Creek Run', 'Cutoff', "Dino's Revenge", 'East Peak', 'East to Central',
    'Easy Gold', 'Eclipse', 'Epiphany', 'Hidden Valley', 'Hyak Face', 'Kendall', "Lower Sarrah's",
    'Milwaukee Ridge', "Mom's", 'New Cut', 'Rampart', 'Revelation', "Roz's", "Sarrah's", "Sissy's",
    'Skiboggan', 'Solitude', 'Sundown', 'Sunnyside', "Vic's",
  ],
};

const LIVE_LIFTS = {
  alpental: [
    { lift_key: 'alpental-magic', name: 'Alpental Magic' },
    { lift_key: 'armstrong-express', name: 'Armstrong Express' },
    { lift_key: 'edelweiss-chair', name: 'Edelweiss Chair' },
    { lift_key: 'internationale-chair', name: 'Internationale Chair' },
    { lift_key: 'sessel-chair', name: 'Sessel Chair' },
    { lift_key: 'st-bernard-chair', name: 'St. Bernard Chair' },
  ],
  'summit west': [
    { lift_key: 'dodge-ridge-chair', name: 'Dodge Ridge Chair' },
    { lift_key: 'julies-chair', name: "Julie's Chair" },
    { lift_key: 'little-thunder-chair', name: 'Little Thunder Chair' },
    { lift_key: 'pacific-crest-chair', name: 'Pacific Crest Chair' },
    { lift_key: 'west-lower-carpet', name: 'West Lower Carpet' },
    { lift_key: 'west-middle-carpet', name: 'West Middle Carpet' },
    { lift_key: 'west-upper-carpet', name: 'West Upper Carpet' },
    { lift_key: 'wildside-chair', name: 'Wildside Chair' },
  ],
  'summit central': [
    { lift_key: 'central-express', name: 'Central Express' },
    { lift_key: 'central-carpet', name: 'Central Carpet' },
    { lift_key: 'easy-street-chair', name: 'Easy Street Chair' },
    { lift_key: 'gallery-chair', name: 'Gallery Chair' },
    { lift_key: 'holiday-chair', name: 'Holiday Chair' },
    { lift_key: 'reggies-chair', name: "Reggie's Chair" },
    { lift_key: 'silver-fir-express', name: 'Silver Fir Express' },
    { lift_key: 'triple-60-chair', name: 'Triple 60 Chair' },
  ],
  'summit east': [
    { lift_key: 'east-peak-chair', name: 'East Peak Chair' },
    { lift_key: 'hidden-valley-chair', name: 'Hidden Valley Chair' },
    { lift_key: 'rampart-chair', name: 'Rampart Chair' },
  ],
};

describe('lift-to-run mapping', () => {
  it('links every live Summit run to at least one lift', () => {
    for (const [area, runs] of Object.entries(LIVE_RUNS)) {
      for (const run of runs) {
        const keys = servedLiftKeysForRun(area, run, LIVE_LIFTS[area]);
        expect(keys.length, `${area}: ${run}`).toBeGreaterThan(0);
        for (const key of keys) {
          expect(LIVE_LIFTS[area].some((lift) => lift.lift_key === key), `${area}: ${run} -> ${key}`).toBe(true);
        }
      }
    }
  });

  it('keeps every mapped run name in the live report list', () => {
    for (const [area, map] of Object.entries(LIFT_RUN_MAP)) {
      const live = new Set(LIVE_RUNS[area].map(normalizeRunName));
      for (const [liftKey, runNames] of Object.entries(map)) {
        for (const runName of runNames) {
          expect(live.has(normalizeRunName(runName)), `${area}: ${liftKey} -> ${runName}`).toBe(true);
        }
      }
    }
  });

  it('matches seeded lift names to resort website lift names', () => {
    const existing = [
      { id: 'chair-2', name: 'Chair 2 (Edelweiss)' },
      { id: 'international', name: 'International' },
      { id: 'st-bernard', name: 'St. Bernard' },
      { id: 'julies', name: "Julie's" },
      { id: 'silver-fir', name: 'Silver Fir' },
      { id: 'central-express', name: 'Central Express' },
    ];
    expect(matchExistingLift(existing, { name: 'Edelweiss Chair' })?.id).toBe('chair-2');
    expect(matchExistingLift(existing, { name: 'Internationale Chair' })?.id).toBe('international');
    expect(matchExistingLift(existing, { name: 'St. Bernard Chair' })?.id).toBe('st-bernard');
    expect(matchExistingLift(existing, { name: "Julie's Chair" })?.id).toBe('julies');
    expect(matchExistingLift(existing, { name: 'Silver Fir Express' })?.id).toBe('silver-fir');
    expect(matchExistingLift(existing, { name: 'Central Express' })?.id).toBe('central-express');
    expect(matchExistingLift(existing, { name: 'Alpental Magic' })).toBeNull();
    expect(normalizeLiftName('West Lower Carpet')).toBe('west lower carpet');
  });

  it('has curated facts for every live Summit lift and no unverified flat-exit warnings', () => {
    for (const lifts of Object.values(LIVE_LIFTS)) {
      for (const lift of lifts) {
        const facts = getLiftFacts({ liftKey: lift.lift_key, name: lift.name });
        expect(facts, lift.name).toBeTruthy();
        expect(facts.traverse_warning).toBeNull();
        expect(facts.snowboard_friendly).toBe(true);
        expect(facts.vertical_feet).toBeGreaterThan(0);
        expect(facts.ride_time_minutes).toBeGreaterThan(0);
        expect(facts.uphill_capacity_per_hour).toBeGreaterThan(0);
      }
    }
    expect(Object.keys(LIFT_FACTS)).toHaveLength(25);
    expect(getLiftFacts({ id: 'chair-2', name: 'Chair 2 (Edelweiss)' })).toMatchObject({
      lift_type: 'fixed_grip', vertical_feet: 1100, ride_time_minutes: 6, uphill_capacity_per_hour: 1395,
    });
    expect(getLiftFacts({ id: 'international', name: 'International' })).toMatchObject({
      lift_type: 'fixed_grip', vertical_feet: 1345, ride_time_minutes: 7.8, traverse_warning: null,
    });
    expect(getLiftFacts({ id: 'wildside', name: 'Wildside' })).toMatchObject({
      lift_type: 'fixed_grip', vertical_feet: 660, ride_time_minutes: 5.3, traverse_warning: null,
    });
  });

  it('parses Magic Carpet lifts and maps ReportPal lift types', () => {
    expect(normalizeReportLiftType({ type: 'Magic Carpet', capacity: 0 })).toBe('magic_carpet');
    expect(normalizeReportLiftType({ type: 'Detachable Chairlift', capacity: 4 })).toBe('high_speed_quad');
    expect(normalizeReportLiftType({ type: 'Chairlift', capacity: 3 })).toBe('fixed_grip');
    expect(normalizeReportLiftType({ type: 'Gondola', capacity: 8 })).toBe('gondola');

    const parsed = parseReportPalLifts({
      liftsUpdated: '2026-12-18T08:00:00Z',
      facilities: {
        areas: {
          area: [{
            name: 'Summit West',
            lifts: {
              lift: [
                { name: 'West Lower Carpet', status: 'Open', type: 'Magic Carpet', capacity: 0, liftIcon: 'magic-carpet', featureIcons: [] },
                { name: 'Wildside Chair', status: 'Closed', type: 'Chairlift', capacity: 4, comment: 'Steep' },
              ],
            },
          }],
        },
      },
    }, { areaName: 'Summit West' });
    expect(parsed.lifts).toHaveLength(2);
    expect(parsed.lifts[0]).toMatchObject({
      lift_key: 'west-lower-carpet', name: 'West Lower Carpet', lift_type: 'magic_carpet', status: 'open', capacity: 0,
    });
    expect(parsed.lifts[1]).toMatchObject({
      lift_key: 'wildside-chair', name: 'Wildside Chair', lift_type: 'fixed_grip', status: 'closed', capacity: 4, comment: 'Steep',
    });
  });
});
