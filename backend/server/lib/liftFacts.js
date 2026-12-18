// Curated published lift facts for The Summit at Snoqualmie.
// These replace generic defaults and old seeded guesses. Flat-exit warnings
// are left empty unless a resort or map source verifies them.

import { slugify } from './util.js';
import { normalizeLiftName } from './liftRuns.js';

export const LIFT_FACTS = Object.freeze({
  'alpental-magic': {
    lift_type: 'magic_carpet', vertical_feet: 33, ride_time_minutes: 1.0, uphill_capacity_per_hour: 600,
    snowboard_friendly: true, traverse_warning: null,
  },
  'armstrong-express': {
    lift_type: 'high_speed_quad', vertical_feet: 1260, ride_time_minutes: 4.7, uphill_capacity_per_hour: 2400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'edelweiss-chair': {
    lift_type: 'fixed_grip', vertical_feet: 1100, ride_time_minutes: 6.0, uphill_capacity_per_hour: 1395,
    snowboard_friendly: true, traverse_warning: null,
  },
  'internationale-chair': {
    lift_type: 'fixed_grip', vertical_feet: 1345, ride_time_minutes: 7.8, uphill_capacity_per_hour: 1356,
    snowboard_friendly: true, traverse_warning: null,
  },
  'sessel-chair': {
    lift_type: 'fixed_grip', vertical_feet: 590, ride_time_minutes: 4.5, uphill_capacity_per_hour: 1800,
    snowboard_friendly: true, traverse_warning: null,
  },
  'st-bernard-chair': {
    lift_type: 'fixed_grip', vertical_feet: 212, ride_time_minutes: 1.8, uphill_capacity_per_hour: 1200,
    snowboard_friendly: true, traverse_warning: null,
  },
  'dodge-ridge-chair': {
    lift_type: 'fixed_grip', vertical_feet: 575, ride_time_minutes: 8.3, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'julies-chair': {
    lift_type: 'fixed_grip', vertical_feet: 287, ride_time_minutes: 3.5, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'little-thunder-chair': {
    lift_type: 'fixed_grip', vertical_feet: 230, ride_time_minutes: 4.2, uphill_capacity_per_hour: 2000,
    snowboard_friendly: true, traverse_warning: null,
  },
  'pacific-crest-chair': {
    lift_type: 'fixed_grip', vertical_feet: 695, ride_time_minutes: 7.7, uphill_capacity_per_hour: 2400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'west-lower-carpet': {
    lift_type: 'magic_carpet', vertical_feet: 23, ride_time_minutes: 1.0, uphill_capacity_per_hour: 600,
    snowboard_friendly: true, traverse_warning: null,
  },
  'west-middle-carpet': {
    lift_type: 'magic_carpet', vertical_feet: 16, ride_time_minutes: 1.0, uphill_capacity_per_hour: 600,
    snowboard_friendly: true, traverse_warning: null,
  },
  'west-upper-carpet': {
    lift_type: 'magic_carpet', vertical_feet: 16, ride_time_minutes: 1.0, uphill_capacity_per_hour: 600,
    snowboard_friendly: true, traverse_warning: null,
  },
  'wildside-chair': {
    lift_type: 'fixed_grip', vertical_feet: 660, ride_time_minutes: 5.3, uphill_capacity_per_hour: 1943,
    snowboard_friendly: true, traverse_warning: null,
  },
  'central-express': {
    lift_type: 'high_speed_quad', vertical_feet: 945, ride_time_minutes: 4.3, uphill_capacity_per_hour: 2400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'central-carpet': {
    lift_type: 'magic_carpet', vertical_feet: 13, ride_time_minutes: 1.0, uphill_capacity_per_hour: 600,
    snowboard_friendly: true, traverse_warning: null,
  },
  'easy-street-chair': {
    lift_type: 'fixed_grip', vertical_feet: 324, ride_time_minutes: 3.7, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'gallery-chair': {
    lift_type: 'fixed_grip', vertical_feet: 350, ride_time_minutes: 4.2, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'holiday-chair': {
    lift_type: 'fixed_grip', vertical_feet: 260, ride_time_minutes: 3.2, uphill_capacity_per_hour: 2370,
    snowboard_friendly: true, traverse_warning: null,
  },
  'reggies-chair': {
    lift_type: 'fixed_grip', vertical_feet: 260, ride_time_minutes: 3.7, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'silver-fir-express': {
    lift_type: 'high_speed_quad', vertical_feet: 1041, ride_time_minutes: 4.3, uphill_capacity_per_hour: 2400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'triple-60-chair': {
    lift_type: 'fixed_grip', vertical_feet: 693, ride_time_minutes: 4.9, uphill_capacity_per_hour: 1800,
    snowboard_friendly: true, traverse_warning: null,
  },
  'east-peak-chair': {
    lift_type: 'fixed_grip', vertical_feet: 1089, ride_time_minutes: 7.3, uphill_capacity_per_hour: 1400,
    snowboard_friendly: true, traverse_warning: null,
  },
  'hidden-valley-chair': {
    lift_type: 'fixed_grip', vertical_feet: 545, ride_time_minutes: 3.8, uphill_capacity_per_hour: 1800,
    snowboard_friendly: true, traverse_warning: null,
  },
  'rampart-chair': {
    lift_type: 'fixed_grip', vertical_feet: 780, ride_time_minutes: 6.7, uphill_capacity_per_hour: 2000,
    snowboard_friendly: true, traverse_warning: null,
  },
});

// Seed IDs and short names that differ from the resort website lift names.
const LIFT_FACT_ALIASES = Object.freeze({
  'chair-2': 'edelweiss-chair',
  edelweiss: 'edelweiss-chair',
  international: 'internationale-chair',
  internationale: 'internationale-chair',
  armstrong: 'armstrong-express',
  sessel: 'sessel-chair',
  'st-bernard': 'st-bernard-chair',
  'dodge-ridge': 'dodge-ridge-chair',
  julies: 'julies-chair',
  'little-thunder': 'little-thunder-chair',
  'pacific-crest': 'pacific-crest-chair',
  wildside: 'wildside-chair',
  central: 'central-express',
  'easy-street': 'easy-street-chair',
  gallery: 'gallery-chair',
  holiday: 'holiday-chair',
  reggies: 'reggies-chair',
  'silver-fir': 'silver-fir-express',
  'triple-60': 'triple-60-chair',
  'east-peak': 'east-peak-chair',
  'hidden-valley': 'hidden-valley-chair',
  rampart: 'rampart-chair',
});

export function resolveLiftFactsKey({ liftKey = null, name = null, id = null } = {}) {
  const candidates = [];
  if (liftKey) candidates.push(String(liftKey).trim().toLowerCase());
  if (name) {
    candidates.push(slugify(name));
    candidates.push(slugify(normalizeLiftName(name)));
  }
  if (id) candidates.push(String(id).trim().toLowerCase());
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (LIFT_FACTS[candidate]) return candidate;
    const alias = LIFT_FACT_ALIASES[candidate];
    if (alias && LIFT_FACTS[alias]) return alias;
  }
  return null;
}

export function getLiftFacts(input = {}) {
  const key = resolveLiftFactsKey(input);
  return key ? LIFT_FACTS[key] : null;
}
