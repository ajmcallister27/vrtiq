// Lift-to-run mapping for Summit at Snoqualmie trail maps.
// ReportPal lists lifts and runs separately and does not publish which runs
// each lift serves. These lists come from the official Summit trail maps.
// Names match the resort website run names so links stay stable across syncs.

import { slugify } from './util.js';

export function normalizeAreaKey(value) {
  let text = String(value || '').trim().toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  if (text.startsWith('summit at snoqualmie ')) text = text.slice('summit at snoqualmie '.length);
  if (text.startsWith('snoqualmie ')) text = `summit ${text.slice('snoqualmie '.length)}`;
  if (['west', 'central', 'east'].includes(text)) text = `summit ${text}`;
  return text;
}

export function normalizeRunName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeLiftName(value) {
  let text = normalizeRunName(value);
  text = text.replace(/\s+(chairlift|chair|express|lift)$/i, '').trim();
  return text;
}

export function liftKeyForName(name) {
  return slugify(name);
}

// Existing seeded lift IDs whose names differ from the resort website names.
export const EXISTING_LIFT_ALIASES = Object.freeze({
  'chair-2': ['edelweiss'],
  international: ['internationale'],
});

export const LIFT_RUN_MAP = Object.freeze({
  alpental: {
    'alpental-magic': ['St. Bernard'],
    'armstrong-express': [
      'Cascade Traverse', "Debbie's Gold", 'Dom', 'Eisfallen', "Ingrid's Inspiration",
      'Meister', 'Strawberry',
    ],
    'edelweiss-chair': [
      'Adrenaline', 'Breakover', 'Cascade Traverse', 'Edelweiss Bowl', 'Edelweiss Valley',
      'Gunmount', 'Kante', 'Powder Bowl', 'Rollen', 'Schluct', 'Shot Six Gate', 'The Fan',
      'Upper International',
    ],
    'internationale-chair': [
      'Felsen', 'Lower International', 'Poma', 'Snake Dance', 'Upper International',
    ],
    'sessel-chair': ['Gala', 'Sessel'],
    'st-bernard-chair': ['St. Bernard'],
  },
  'summit west': {
    'dodge-ridge-chair': [
      'Big Bill', 'Canyon Road', 'Dodge Ridge', 'Easy Rider', 'Lower Thunderbird',
      'Racers Row', 'Rodeo',
    ],
    'julies-chair': ['Easy Rider', "Julie's", 'Racers Row'],
    'little-thunder-chair': ['Easy Rider', 'Little Thunder'],
    'pacific-crest-chair': [
      '360 Bowl', 'Beaver Lake', 'Big Bill', 'Freeriders', 'Lower Thunderbird',
      'Thunderbird', 'Thunderbolt', 'West to Central Upper',
    ],
    'west-lower-carpet': ['Easy Rider', 'Little Thunder'],
    'west-middle-carpet': ['Easy Rider', 'Little Thunder'],
    'west-upper-carpet': ['Easy Rider', 'Little Thunder'],
    'wildside-chair': [
      '360 Bowl', 'Freeriders', 'Lower Wildside', 'Monster Alley', 'Thunderbird',
      'Thunderbolt', 'Upper Wildside', 'West to Central Lower', 'West to Central Upper',
    ],
  },
  'summit central': {
    'central-express': [
      'Alpine', 'Bonanza Face', 'Central to East', 'Central to West Upper', 'Freefall',
      'Golden Nugget', 'Mountaineers', 'Nose Dive', 'Parachute', 'Revenge', 'Rip Cord',
      'Show Off', 'Top Traverse', 'Triple 60 Face',
    ],
    'central-carpet': ['Broadway', 'Pigs In Space', 'Short Cut', 'Sunrise'],
    'easy-street-chair': ['Broadway', 'Pigs In Space', 'Short Cut', 'Sunrise'],
    'gallery-chair': ['Broadway', 'Gallery'],
    'holiday-chair': ['Broadway', 'Holiday'],
    'reggies-chair': ['Broadway', 'Gallery', 'Holiday'],
    'silver-fir-express': [
      'Alpine', 'Bonanza Face', 'Central to East', 'Golden Nugget', 'Hog Wild',
      'Inspiration', 'Lower Outback', 'Silver Fir Face', 'Silver Fir -Lower',
      'Silver Nugget', 'Sluice Box', "Tanner's Pass", 'Top Traverse', 'Upper Outback',
      'Wayback', 'Wildcat',
    ],
    'triple-60-chair': [
      'Central to East', 'Central to West Upper', 'Freefall', 'Mountaineers', 'Nose Dive',
      'Parachute', 'Revenge', 'Rip Cord', 'Show Off', 'Top Traverse', 'Triple 60',
      'Triple 60 Face',
    ],
  },
  'summit east': {
    'east-peak-chair': [
      'Blowdown', 'Creek Run', "Dino's Revenge", 'East Peak', 'East to Central',
      'Easy Gold', 'Hyak Face', "Roz's",
    ],
    'hidden-valley-chair': [
      'Chikamin', 'Cutoff', 'Eclipse', 'Epiphany', 'Hidden Valley', 'Kendall',
      'Revelation', "Roz's", 'Solitude', 'Sundown',
    ],
    'rampart-chair': [
      'Blowdown', 'Chikamin', 'Creek Run', 'Cutoff', 'East to Central', 'Easy Gold',
      'Kendall', "Lower Sarrah's", 'Milwaukee Ridge', "Mom's", 'New Cut', 'Rampart',
      "Sarrah's", "Sissy's", 'Skiboggan', 'Solitude', 'Sunnyside', "Vic's",
    ],
  },
});

export function getLiftRunMap(areaName) {
  return LIFT_RUN_MAP[normalizeAreaKey(areaName)] || {};
}

/**
 * Return the resort website lift keys that serve one run. Curated map links
 * win; a name fallback keeps other resorts and new lifts useful.
 */
export function servedLiftKeysForRun(areaName, runName, lifts = []) {
  const keys = new Set();
  const normalizedRun = normalizeRunName(runName);
  if (!normalizedRun) return [];
  const map = getLiftRunMap(areaName);
  for (const [liftKey, runNames] of Object.entries(map)) {
    if (runNames.some((name) => normalizeRunName(name) === normalizedRun)) keys.add(liftKey);
  }
  for (const lift of lifts) {
    if (!lift?.lift_key) continue;
    const liftName = normalizeLiftName(lift.name);
    if (!liftName) continue;
    if (normalizedRun === liftName || normalizedRun.startsWith(`${liftName} `)) {
      keys.add(lift.lift_key);
    }
  }
  return [...keys];
}

/** Find the app lift that matches one resort website lift. */
export function matchExistingLift(existingLifts, reportLift) {
  const target = normalizeLiftName(reportLift?.name);
  if (!target) return null;
  for (const lift of existingLifts) {
    const candidates = new Set([normalizeLiftName(lift.name), lift.id]);
    const paren = /\(([^)]+)\)/.exec(String(lift.name || ''));
    if (paren) candidates.add(normalizeLiftName(paren[1]));
    for (const alias of EXISTING_LIFT_ALIASES[lift.id] || []) candidates.add(alias);
    if (candidates.has(target)) return lift;
  }
  return null;
}
