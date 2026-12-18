// Idempotent seed data for local and first-run databases.

import { all, batch, get, run, transaction } from './lib/db.js';
import { hashPassword } from './lib/auth.js';
import { generateDefaultCurves } from './lib/admin.js';
import { recalculateAllWaitStates } from './lib/forecast.js';
import { recomputeAllOperatingStates } from './lib/liftStatus.js';
import { getLiftFacts } from './lib/liftFacts.js';
import { getLocalParts, nowIso, uuid } from './lib/util.js';

export const SEED_ACCOUNTS = {
  superAdmin: { email: 'admin@vrtiq.app', password: 'vrtiq-demo-2026' },
  alpentalOperator: { email: 'operator@alpental.com', password: 'alpental-demo-2026' },
  snoqualmieOperator: { email: 'operator@summitwest.com', password: 'summitwest-demo-2026' },
};

function boxAround(lng, lat, halfLng, halfLat) {
  const west = Number((lng - halfLng).toFixed(6));
  const east = Number((lng + halfLng).toFixed(6));
  const south = Number((lat - halfLat).toFixed(6));
  const north = Number((lat + halfLat).toFixed(6));
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  };
}

function makeLiftGeofences({ baseLng, baseLat, topLng, topLat }) {
  return {
    queue_entry_geofence: boxAround(baseLng, baseLat, 0.00045, 0.00025),
    chair_load_geofence: boxAround(baseLng + 0.001, baseLat, 0.00035, 0.00022),
    top_unload_geofence: boxAround(topLng, topLat, 0.001, 0.0006),
  };
}

function buildResortSeed() {
  return [
    {
      id: 'alpental',
      name: 'Alpental',
      region: 'Snoqualmie Pass, WA',
      timezone: 'America/Los_Angeles',
      pass_tier: 'independent',
      runs_feed: { type: 'reportpal', url: 'https://summitatsnoqualmie.com/alpental/mountain-report', area: 'Alpental' },
      base_elevation_ft: 3140,
      summit_elevation_ft: 5400,
      perimeter_polygon: {
        type: 'Polygon',
        coordinates: [[
          [-121.436, 47.439], [-121.418, 47.4375], [-121.4085, 47.4495],
          [-121.4145, 47.456], [-121.432, 47.4545], [-121.436, 47.439],
        ]],
      },
      snow: {
        new_snow_24h_inches: 7.0,
        base_depth_inches: 58,
        surface_condition: 'Powder over packed base',
        wind_mph: 8,
        demand_multiplier: 1.3,
      },
      lifts: [
        {
          id: 'armstrong-express', name: 'Armstrong Express', lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 5, total_runs_count: 7, terrain_difficulty: ['green', 'blue', 'black'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1260, ride_time_minutes: 4.7,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['sessel', 'chair-2'],
          baseLng: -121.426, baseLat: 47.4417, topLng: -121.424, topLat: 47.4522, peakWait: 19,
        },
        {
          id: 'chair-2', name: 'Chair 2 (Edelweiss)', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1100, ride_time_minutes: 6.0,
          uphill_capacity_per_hour: 1395, adjacent_overflow_lift_ids: ['armstrong-express', 'international'],
          baseLng: -121.4305, baseLat: 47.4422, topLng: -121.43, topLat: 47.4508, peakWait: 13,
        },
        {
          id: 'international', name: 'International', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 3, total_runs_count: 4, terrain_difficulty: ['blue', 'black', 'double_black'],
          snowboard_friendly: true, traverse_warning: null,
          vertical_feet: 1345, ride_time_minutes: 7.8, uphill_capacity_per_hour: 1356,
          adjacent_overflow_lift_ids: ['armstrong-express', 'sessel'],
          baseLng: -121.4215, baseLat: 47.4425, topLng: -121.4195, topLat: 47.453, peakWait: 11,
        },
        {
          id: 'sessel', name: 'Sessel', lift_type: 'fixed_grip', status: 'closed',
          active_runs_count: 0, total_runs_count: 3, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 590, ride_time_minutes: 4.5,
          uphill_capacity_per_hour: 1800, adjacent_overflow_lift_ids: ['armstrong-express', 'chair-2'],
          baseLng: -121.4245, baseLat: 47.4428, topLng: -121.427, topLat: 47.4515, peakWait: 9,
        },
        {
          id: 'st-bernard', name: 'St. Bernard', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 2, total_runs_count: 2, terrain_difficulty: ['green'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 212, ride_time_minutes: 1.8,
          uphill_capacity_per_hour: 1200, adjacent_overflow_lift_ids: ['armstrong-express', 'sessel'],
          baseLng: -121.4228, baseLat: 47.4429, topLng: -121.4235, topLat: 47.444, peakWait: 5,
        },
      ],
    },
    {
      id: 'snoqualmie-west',
      name: 'Summit at Snoqualmie-West',
      region: 'Snoqualmie Pass, WA',
      timezone: 'America/Los_Angeles',
      pass_tier: 'mid_tier',
      runs_feed: { type: 'reportpal', url: 'https://summitatsnoqualmie.com/mountain-report', area: 'Summit West' },
      base_elevation_ft: 3020,
      summit_elevation_ft: 4020,
      perimeter_polygon: {
        type: 'Polygon',
        coordinates: [[
          [-121.428, 47.4165], [-121.4085, 47.4155], [-121.401, 47.4275],
          [-121.406, 47.433], [-121.422, 47.432], [-121.428, 47.4165],
        ]],
      },
      snow: {
        new_snow_24h_inches: 2.0,
        base_depth_inches: 44,
        surface_condition: 'Groomed packed powder',
        wind_mph: 5,
        demand_multiplier: 1.05,
      },
      lifts: [
        {
          id: 'dodge-ridge', name: 'Dodge Ridge', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 575, ride_time_minutes: 8.3,
          uphill_capacity_per_hour: 1400, adjacent_overflow_lift_ids: ['julies', 'pacific-crest'],
          baseLng: -121.4205, baseLat: 47.419, topLng: -121.418, topLat: 47.4285, peakWait: 13,
        },
        {
          id: 'julies', name: "Julie's", lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 5, total_runs_count: 6, terrain_difficulty: ['green', 'blue', 'black'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 287, ride_time_minutes: 3.5,
          uphill_capacity_per_hour: 1400, adjacent_overflow_lift_ids: ['dodge-ridge', 'pacific-crest'],
          baseLng: -121.416, baseLat: 47.4195, topLng: -121.414, topLat: 47.4295, peakWait: 16,
        },
        {
          id: 'wildside', name: 'Wildside', lift_type: 'fixed_grip', status: 'wind_hold',
          active_runs_count: 0, total_runs_count: 3, terrain_difficulty: ['blue', 'black'],
          snowboard_friendly: true, traverse_warning: null,
          vertical_feet: 660, ride_time_minutes: 5.3, uphill_capacity_per_hour: 1943,
          adjacent_overflow_lift_ids: ['julies', 'pacific-crest'],
          baseLng: -121.4115, baseLat: 47.42, topLng: -121.409, topLat: 47.429, peakWait: 10,
        },
        {
          id: 'pacific-crest', name: 'Pacific Crest', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 695, ride_time_minutes: 7.7,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['dodge-ridge', 'julies'],
          baseLng: -121.4145, baseLat: 47.4205, topLng: -121.4115, topLat: 47.43, peakWait: 14,
        },
        {
          id: 'little-thunder', name: 'Little Thunder', lift_type: 'fixed_grip', status: 'hold',
          active_runs_count: 0, total_runs_count: 2, terrain_difficulty: ['green'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 230, ride_time_minutes: 4.2,
          uphill_capacity_per_hour: 2000, adjacent_overflow_lift_ids: ['dodge-ridge'],
          baseLng: -121.4185, baseLat: 47.4208, topLng: -121.419, topLat: 47.4222, peakWait: 5,
        },
      ],
    },
    {
      id: 'snoqualmie-central',
      name: 'Summit at Snoqualmie-Central',
      region: 'Snoqualmie Pass, WA',
      timezone: 'America/Los_Angeles',
      pass_tier: 'mid_tier',
      runs_feed: { type: 'reportpal', url: 'https://summitatsnoqualmie.com/mountain-report', area: 'Summit Central' },
      base_elevation_ft: 3020,
      summit_elevation_ft: 4000,
      perimeter_polygon: {
        type: 'Polygon',
        coordinates: [[
          [-121.406, 47.413], [-121.378, 47.413], [-121.377, 47.432],
          [-121.392, 47.4335], [-121.405, 47.431], [-121.406, 47.413],
        ]],
      },
      snow: {
        new_snow_24h_inches: 3.0,
        base_depth_inches: 47,
        surface_condition: 'Packed powder',
        wind_mph: 6,
        demand_multiplier: 1.1,
      },
      lifts: [
        {
          id: 'triple-60', name: 'Triple 60', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 3, total_runs_count: 4, terrain_difficulty: ['blue', 'black'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 693, ride_time_minutes: 4.9,
          uphill_capacity_per_hour: 1800, adjacent_overflow_lift_ids: ['central-express', 'silver-fir'],
          baseLng: -121.398, baseLat: 47.4185, topLng: -121.3945, topLat: 47.4245, peakWait: 12,
        },
        {
          id: 'central-express', name: 'Central Express', lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue', 'terrain_park'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 945, ride_time_minutes: 4.3,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['silver-fir', 'triple-60'],
          baseLng: -121.392, baseLat: 47.419, topLng: -121.388, topLat: 47.426, peakWait: 14,
        },
        {
          id: 'silver-fir', name: 'Silver Fir', lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['blue', 'black'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1041, ride_time_minutes: 4.3,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['central-express', 'triple-60'],
          baseLng: -121.386, baseLat: 47.419, topLng: -121.382, topLat: 47.427, peakWait: 13,
        },
      ],
    },
  ];
}

// Seeded cross-area connections. The Wildside lift is the West-to-Central
// connector; closing this edge in the admin stops Central lifts from being
// suggested from Wildside. Admins can add, edit, or close any connection.
const SEED_CONNECTIONS = [
  {
    id: 'wildside-triple-60',
    from: 'wildside',
    to: 'triple-60',
    status: 'open',
    label: 'Wildside crossover (West to Central)',
    notes: 'Ride Wildside from West Summit, then cross to Triple 60 at Central when this connection is open.',
  },
];

async function seedOneResort(db, spec, now) {
  const timestamp = nowIso(now);
  if (!(await get(db, 'SELECT id FROM resorts WHERE id = ?', spec.id))) {
    await run(
      db,
      `INSERT INTO resorts (id, name, region, timezone, pass_tier, base_elevation_ft, summit_elevation_ft, perimeter_polygon, status_feed_url, status_feed_type, status_feed_mapping, runs_feed_type, runs_feed_url, runs_feed_area, rfid_api_key_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'manual', NULL, ?, ?, ?, NULL, 1, ?, ?)`,
      spec.id,
      spec.name,
      spec.region,
      spec.timezone,
      spec.pass_tier,
      spec.base_elevation_ft,
      spec.summit_elevation_ft,
      JSON.stringify(spec.perimeter_polygon),
      spec.runs_feed?.type || 'manual',
      spec.runs_feed?.url || null,
      spec.runs_feed?.area || null,
      timestamp,
      timestamp
    );
  }

  for (const lift of spec.lifts) {
    const facts = getLiftFacts({ id: lift.id, name: lift.name });
    const liftData = facts ? { ...lift, ...facts } : lift;
    const geofences = makeLiftGeofences(liftData);
    if (!(await get(db, 'SELECT id FROM lifts WHERE id = ?', liftData.id))) {
      await run(
        db,
        `INSERT INTO lifts (id, resort_id, name, lift_type, status, declared_status, declared_at, status_reason, active_runs_count, total_runs_count, terrain_difficulty, snowboard_friendly, traverse_warning, vertical_feet, ride_time_minutes, uphill_capacity_per_hour, adjacent_overflow_lift_ids, queue_entry_geofence, chair_load_geofence, top_unload_geofence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'declared', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        liftData.id,
        spec.id,
        liftData.name,
        liftData.lift_type,
        liftData.status,
        liftData.status,
        timestamp,
        liftData.active_runs_count,
        liftData.total_runs_count,
        JSON.stringify(liftData.terrain_difficulty),
        liftData.snowboard_friendly ? 1 : 0,
        liftData.traverse_warning,
        liftData.vertical_feet,
        liftData.ride_time_minutes,
        liftData.uphill_capacity_per_hour,
        JSON.stringify(liftData.adjacent_overflow_lift_ids),
        JSON.stringify(geofences.queue_entry_geofence),
        JSON.stringify(geofences.chair_load_geofence),
        JSON.stringify(geofences.top_unload_geofence),
        timestamp,
        timestamp
      );
    }
    const existingCurves = await get(db, 'SELECT COUNT(*) AS count FROM historical_wait_curves WHERE lift_id = ?', liftData.id);
    if (!existingCurves || existingCurves.count === 0) {
      const curves = generateDefaultCurves({ uphill_capacity_per_hour: liftData.uphill_capacity_per_hour, vertical_feet: liftData.vertical_feet }, { peakWait: liftData.peakWait });
      const curveInserts = curves.map((curve) => ({
        sql: 'INSERT OR IGNORE INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)',
        params: [
          `${liftData.id}-${curve.day_type}-${curve.hour_local}`,
          liftData.id,
          curve.day_type,
          curve.hour_local,
          curve.baseline_wait_minutes,
          curve.powder_day_multiplier,
        ],
      }));
      await batch(db, curveInserts);
    }
  }

  const existingSnow = await get(db, 'SELECT id FROM snow_conditions WHERE resort_id = ? LIMIT 1', spec.id);
  if (!existingSnow) {
    const localDate = getLocalParts(spec.timezone, now).dateString;
    await run(
      db,
      'INSERT INTO snow_conditions (id, resort_id, recorded_date, new_snow_24h_inches, base_depth_inches, surface_condition, wind_mph, demand_multiplier, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `snow-${spec.id}-${localDate}`,
      spec.id,
      localDate,
      spec.snow.new_snow_24h_inches,
      spec.snow.base_depth_inches,
      spec.snow.surface_condition,
      spec.snow.wind_mph,
      spec.snow.demand_multiplier,
      timestamp
    );
  }

}

async function seedUser(db, { email, password, role, assignedResortId, now }) {
  const existing = await get(db, 'SELECT id FROM users WHERE email = ?', email);
  if (existing) return;
  await run(
    db,
    'INSERT INTO users (id, email, password_hash, role, access_level, assigned_resort_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    uuid(),
    email,
    hashPassword(password),
    role,
    role === 'super_admin' ? 'super_admin' : 'manager',
    assignedResortId || null,
    nowIso(now)
  );
}

async function seedConnections(db, now) {
  const timestamp = nowIso(now);
  for (const connection of SEED_CONNECTIONS) {
    const fromLift = await get(db, 'SELECT id FROM lifts WHERE id = ?', connection.from);
    const toLift = await get(db, 'SELECT id FROM lifts WHERE id = ?', connection.to);
    if (!fromLift || !toLift) continue;
    const existing = await get(db, 'SELECT id FROM lift_connections WHERE from_lift_id = ? AND to_lift_id = ?', connection.from, connection.to);
    if (existing) continue;
    await run(
      db,
      'INSERT INTO lift_connections (id, from_lift_id, to_lift_id, status, label, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      connection.id, connection.from, connection.to, connection.status, connection.label, connection.notes, timestamp, timestamp
    );
  }
}

export async function seedDatabase(db, { now = new Date() } = {}) {
  const specs = buildResortSeed();
  await transaction(db, async (txDb) => {
    for (const spec of specs) await seedOneResort(txDb, spec, now);
    await seedUser(txDb, { ...SEED_ACCOUNTS.superAdmin, role: 'super_admin', assignedResortId: null, now });
    await seedUser(txDb, { ...SEED_ACCOUNTS.alpentalOperator, role: 'resort_operator', assignedResortId: 'alpental', now });
    await seedUser(txDb, { ...SEED_ACCOUNTS.snoqualmieOperator, role: 'resort_operator', assignedResortId: 'snoqualmie-west', now });
    await seedConnections(txDb, now);
  });
  // No demo analytics or demo wait readings are seeded. Analytics, wait
  // reports, predictions, and phone-motion lift status come from real app use.
  await recomputeAllOperatingStates(db, { now });
  const states = await recalculateAllWaitStates(db, { now });
  return {
    resorts: (await all(db, 'SELECT id, name FROM resorts ORDER BY name')).map((row) => row.id),
    lifts: (await all(db, 'SELECT id FROM lifts')).length,
    wait_states: states.length,
    generated_at: nowIso(now),
  };
}
