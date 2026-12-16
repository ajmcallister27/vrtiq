import { all, batch, get, run, transaction } from './lib/db.js';
import { hashPassword } from './lib/auth.js';
import { generateDefaultCurves } from './lib/admin.js';
import { recalculateAllWaitStates, insertObservation, insertDownhillArrival } from './lib/forecast.js';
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
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1650, ride_time_minutes: 7.0,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['sessel', 'chair-2'],
          baseLng: -121.426, baseLat: 47.4417, topLng: -121.424, topLat: 47.4522, peakWait: 19,
        },
        {
          id: 'chair-2', name: 'Chair 2 (Edelweiss)', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1050, ride_time_minutes: 9.0,
          uphill_capacity_per_hour: 1200, adjacent_overflow_lift_ids: ['armstrong-express', 'international'],
          baseLng: -121.4305, baseLat: 47.4422, topLng: -121.43, topLat: 47.4508, peakWait: 13,
        },
        {
          id: 'international', name: 'International', lift_type: 'fixed_grip', status: 'open',
          active_runs_count: 3, total_runs_count: 4, terrain_difficulty: ['blue', 'black', 'double_black'],
          snowboard_friendly: false,
          traverse_warning: 'Long flat cat-track exit from the top — skate or unstrap.',
          vertical_feet: 1400, ride_time_minutes: 10.5, uphill_capacity_per_hour: 900,
          adjacent_overflow_lift_ids: ['armstrong-express', 'sessel'],
          baseLng: -121.4215, baseLat: 47.4425, topLng: -121.4195, topLat: 47.453, peakWait: 11,
        },
        {
          id: 'sessel', name: 'Sessel', lift_type: 'high_speed_quad', status: 'closed',
          active_runs_count: 0, total_runs_count: 3, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1200, ride_time_minutes: 6.5,
          uphill_capacity_per_hour: 1800, adjacent_overflow_lift_ids: ['armstrong-express', 'chair-2'],
          baseLng: -121.4245, baseLat: 47.4428, topLng: -121.427, topLat: 47.4515, peakWait: 9,
        },
        {
          id: 'st-bernard', name: 'St. Bernard', lift_type: 'surface', status: 'open',
          active_runs_count: 2, total_runs_count: 2, terrain_difficulty: ['green'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 300, ride_time_minutes: 2.5,
          uphill_capacity_per_hour: 700, adjacent_overflow_lift_ids: ['armstrong-express', 'sessel'],
          baseLng: -121.4228, baseLat: 47.4429, topLng: -121.4235, topLat: 47.444, peakWait: 5,
        },
      ],
      sponsors: [
        {
          id: 'sp-alpental-lodge', business_name: 'Alpental Lodge & Grill', category: 'lodge_dining',
          headline: 'Hot cocoa + fries after the laps', offer_details: '$5 cocoa and fries combo from 11am–2pm.',
          cta_text: 'View lunch menu', cta_url: 'https://example.com/alpental-lodge', trigger_min_wait_minutes: 15,
          active_start_hour: 11, active_end_hour: 14, is_active: 1,
        },
        {
          id: 'sp-summit-tune', business_name: 'Summit Ski & Board Tune', category: 'ski_shop',
          headline: 'Fresh wax while you warm up', offer_details: '$10 off a hot wax or edge tune on powder days.',
          cta_text: 'Book a tune', cta_url: 'https://example.com/summit-tune', trigger_min_wait_minutes: 8,
          active_start_hour: 0, active_end_hour: 23, is_active: 1,
        },
      ],
      tokens: [
        { id: 'token-alp-school', token_code: 'ALP-SCHOOL-26', group_label: 'Alpental Ski School' },
      ],
      liveObservations: [
        { lift_id: 'armstrong-express', entries: [{ seconds: 780, minutesAgo: 9, offline: false }, { seconds: 1020, minutesAgo: 2, offline: false }] },
        { lift_id: 'chair-2', entries: [{ seconds: 660, minutesAgo: 6, offline: false }, { seconds: 600, minutesAgo: 2, offline: true }] },
      ],
      downhillArrivals: [
        { lift_id: 'armstrong-express', minutesAgo: 8, velocity: 11.2 },
        { lift_id: 'armstrong-express', minutesAgo: 5, velocity: 9.8 },
        { lift_id: 'armstrong-express', minutesAgo: 2, velocity: 10.4 },
      ],
    },
    {
      id: 'snoqualmie-west',
      name: 'Summit at Snoqualmie-West',
      region: 'Snoqualmie Pass, WA',
      timezone: 'America/Los_Angeles',
      pass_tier: 'mid_tier',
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
          id: 'dodge-ridge', name: 'Dodge Ridge', lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 900, ride_time_minutes: 5.5,
          uphill_capacity_per_hour: 2000, adjacent_overflow_lift_ids: ['julies', 'pacific-crest'],
          baseLng: -121.4205, baseLat: 47.419, topLng: -121.418, topLat: 47.4285, peakWait: 13,
        },
        {
          id: 'julies', name: "Julie's", lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 5, total_runs_count: 6, terrain_difficulty: ['green', 'blue', 'black'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1000, ride_time_minutes: 6.0,
          uphill_capacity_per_hour: 2200, adjacent_overflow_lift_ids: ['dodge-ridge', 'pacific-crest'],
          baseLng: -121.416, baseLat: 47.4195, topLng: -121.414, topLat: 47.4295, peakWait: 16,
        },
        {
          id: 'wildside', name: 'Wildside', lift_type: 'fixed_grip', status: 'wind_hold',
          active_runs_count: 0, total_runs_count: 3, terrain_difficulty: ['blue', 'black'],
          snowboard_friendly: false,
          traverse_warning: 'Narrow uphill traverse from the Wildside top — snowboarders may need to unstrap.',
          vertical_feet: 800, ride_time_minutes: 7.0, uphill_capacity_per_hour: 1400,
          adjacent_overflow_lift_ids: ['julies', 'pacific-crest'],
          baseLng: -121.4115, baseLat: 47.42, topLng: -121.409, topLat: 47.429, peakWait: 10,
        },
        {
          id: 'pacific-crest', name: 'Pacific Crest', lift_type: 'high_speed_quad', status: 'open',
          active_runs_count: 4, total_runs_count: 5, terrain_difficulty: ['green', 'blue'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 1100, ride_time_minutes: 6.0,
          uphill_capacity_per_hour: 2400, adjacent_overflow_lift_ids: ['dodge-ridge', 'julies'],
          baseLng: -121.4145, baseLat: 47.4205, topLng: -121.4115, topLat: 47.43, peakWait: 14,
        },
        {
          id: 'little-thunder', name: 'Little Thunder', lift_type: 'surface', status: 'hold',
          active_runs_count: 0, total_runs_count: 2, terrain_difficulty: ['green'],
          snowboard_friendly: true, traverse_warning: null, vertical_feet: 250, ride_time_minutes: 2.5,
          uphill_capacity_per_hour: 700, adjacent_overflow_lift_ids: ['dodge-ridge'],
          baseLng: -121.4185, baseLat: 47.4208, topLng: -121.419, topLat: 47.4222, peakWait: 5,
        },
      ],
      sponsors: [
        {
          id: 'sp-west-lodge', business_name: 'West Base Lodge', category: 'lodge_dining',
          headline: 'Midday chili + cocoa special', offer_details: 'Warm up with a $9 chili bowl and cocoa from 11am–2pm.',
          cta_text: 'See today’s specials', cta_url: 'https://example.com/west-lodge', trigger_min_wait_minutes: 12,
          active_start_hour: 11, active_end_hour: 14, is_active: 1,
        },
        {
          id: 'sp-snoqualmie-rentals', business_name: 'Snoqualmie Rentals & Repair', category: 'rental_tune',
          headline: 'Demo skis ready at the base', offer_details: '20% off afternoon demos and same-day wax service.',
          cta_text: 'Reserve gear', cta_url: 'https://example.com/snoqualmie-rentals', trigger_min_wait_minutes: 7,
          active_start_hour: 0, active_end_hour: 23, is_active: 1,
        },
      ],
      tokens: [
        { id: 'token-west-school', token_code: 'WEST-SCHOOL-26', group_label: 'Summit West Snowsports' },
      ],
      liveObservations: [
        { lift_id: 'julies', entries: [{ seconds: 720, minutesAgo: 7, offline: false }, { seconds: 660, minutesAgo: 3, offline: false }] },
        { lift_id: 'pacific-crest', entries: [{ seconds: 600, minutesAgo: 4, offline: false }] },
        { lift_id: 'dodge-ridge', entries: [{ seconds: 540, minutesAgo: 3, offline: true }] },
      ],
      downhillArrivals: [
        { lift_id: 'julies', minutesAgo: 6, velocity: 9.5 },
        { lift_id: 'julies', minutesAgo: 3, velocity: 10.1 },
      ],
    },
  ];
}

async function seedOneResort(db, spec, now) {
  const timestamp = nowIso(now);
  if (!(await get(db, 'SELECT id FROM resorts WHERE id = ?', spec.id))) {
    await run(
      db,
      `INSERT INTO resorts (id, name, region, timezone, pass_tier, base_elevation_ft, summit_elevation_ft, perimeter_polygon, status_feed_url, status_feed_type, status_feed_mapping, rfid_api_key_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'manual', NULL, NULL, 1, ?, ?)`,
      spec.id,
      spec.name,
      spec.region,
      spec.timezone,
      spec.pass_tier,
      spec.base_elevation_ft,
      spec.summit_elevation_ft,
      JSON.stringify(spec.perimeter_polygon),
      timestamp,
      timestamp
    );
  }

  for (const lift of spec.lifts) {
    const geofences = makeLiftGeofences(lift);
    if (!(await get(db, 'SELECT id FROM lifts WHERE id = ?', lift.id))) {
      await run(
        db,
        `INSERT INTO lifts (id, resort_id, name, lift_type, status, active_runs_count, total_runs_count, terrain_difficulty, snowboard_friendly, traverse_warning, vertical_feet, ride_time_minutes, uphill_capacity_per_hour, adjacent_overflow_lift_ids, queue_entry_geofence, chair_load_geofence, top_unload_geofence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        lift.id,
        spec.id,
        lift.name,
        lift.lift_type,
        lift.status,
        lift.active_runs_count,
        lift.total_runs_count,
        JSON.stringify(lift.terrain_difficulty),
        lift.snowboard_friendly ? 1 : 0,
        lift.traverse_warning,
        lift.vertical_feet,
        lift.ride_time_minutes,
        lift.uphill_capacity_per_hour,
        JSON.stringify(lift.adjacent_overflow_lift_ids),
        JSON.stringify(geofences.queue_entry_geofence),
        JSON.stringify(geofences.chair_load_geofence),
        JSON.stringify(geofences.top_unload_geofence),
        timestamp,
        timestamp
      );
    }
    const existingCurves = await get(db, 'SELECT COUNT(*) AS count FROM historical_wait_curves WHERE lift_id = ?', lift.id);
    if (!existingCurves || existingCurves.count === 0) {
      const curves = generateDefaultCurves({ uphill_capacity_per_hour: lift.uphill_capacity_per_hour, vertical_feet: lift.vertical_feet }, { peakWait: lift.peakWait });
      const curveInserts = curves.map((curve) => ({
        sql: 'INSERT OR IGNORE INTO historical_wait_curves (id, lift_id, day_type, hour_local, baseline_wait_minutes, powder_day_multiplier) VALUES (?, ?, ?, ?, ?, ?)',
        params: [
          `${lift.id}-${curve.day_type}-${curve.hour_local}`,
          lift.id,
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

  for (const sponsor of spec.sponsors) {
    if (!(await get(db, 'SELECT id FROM sponsored_placements WHERE id = ?', sponsor.id))) {
      await run(
        db,
        `INSERT INTO sponsored_placements (id, resort_id, business_name, category, headline, offer_details, cta_text, cta_url, trigger_min_wait_minutes, active_start_hour, active_end_hour, impressions, clicks, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
        sponsor.id, spec.id, sponsor.business_name, sponsor.category, sponsor.headline, sponsor.offer_details,
        sponsor.cta_text, sponsor.cta_url, sponsor.trigger_min_wait_minutes, sponsor.active_start_hour,
        sponsor.active_end_hour, sponsor.is_active, timestamp, timestamp
      );
    }
  }

  for (const token of spec.tokens) {
    if (!(await get(db, 'SELECT id FROM instructor_seed_tokens WHERE id = ? OR token_code = ?', token.id, token.token_code))) {
      await run(
        db,
        'INSERT INTO instructor_seed_tokens (id, token_code, resort_id, group_label, activation_count, observations_count, is_active, created_at) VALUES (?, ?, ?, ?, 0, 0, 1, ?)',
        token.id, token.token_code, spec.id, token.group_label, timestamp
      );
    }
  }

  // Seed recent live readings once per 15-minute window so some lifts start in
  // live and blended modes while others remain on predictive forecasts.
  const nowMs = new Date(now).getTime();
  const cutoff = new Date(nowMs - 15 * 60_000).toISOString();
  const upper = nowIso(now);
  for (const group of spec.liveObservations || []) {
    const recent = await get(
      db,
      'SELECT COUNT(*) AS count FROM anonymized_queue_observations WHERE lift_id = ? AND observed_at_utc >= ? AND observed_at_utc <= ?',
      group.lift_id,
      cutoff,
      upper
    );
    if (recent && recent.count > 0) continue;
    for (const entry of group.entries) {
      await insertObservation(db, {
        observation_id: uuid(),
        lift_id: group.lift_id,
        observed_at_utc: new Date(nowMs - entry.minutesAgo * 60_000).toISOString(),
        wait_seconds: entry.seconds,
        source: 'passive_geofence',
        is_offline_backfill: entry.offline,
      });
    }
  }
  for (const arrival of spec.downhillArrivals || []) {
    const recent = await get(
      db,
      'SELECT COUNT(*) AS count FROM downhill_arrivals WHERE lift_id = ? AND arrived_at_utc >= ? AND arrived_at_utc <= ?',
      arrival.lift_id,
      cutoff,
      upper
    );
    if (recent && recent.count > 0) continue;
    await insertDownhillArrival(db, {
      resort_id: spec.id,
      lift_id: arrival.lift_id,
      arrived_at_utc: new Date(nowMs - arrival.minutesAgo * 60_000).toISOString(),
      velocity_mps: arrival.velocity,
    });
  }
}

async function seedUser(db, { email, password, role, assignedResortId, now }) {
  const existing = await get(db, 'SELECT id FROM users WHERE email = ?', email);
  if (existing) return;
  await run(
    db,
    'INSERT INTO users (id, email, password_hash, role, assigned_resort_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    uuid(),
    email,
    hashPassword(password),
    role,
    assignedResortId || null,
    nowIso(now)
  );
}

export async function seedDatabase(db, { now = new Date() } = {}) {
  const specs = buildResortSeed();
  await transaction(db, async (txDb) => {
    for (const spec of specs) await seedOneResort(txDb, spec, now);
    await seedUser(txDb, { ...SEED_ACCOUNTS.superAdmin, role: 'super_admin', assignedResortId: null, now });
    await seedUser(txDb, { ...SEED_ACCOUNTS.alpentalOperator, role: 'resort_operator', assignedResortId: 'alpental', now });
    await seedUser(txDb, { ...SEED_ACCOUNTS.snoqualmieOperator, role: 'resort_operator', assignedResortId: 'snoqualmie-west', now });
  });
  const states = await recalculateAllWaitStates(db, { now });
  return {
    resorts: (await all(db, 'SELECT id, name FROM resorts ORDER BY name')).map((row) => row.id),
    lifts: (await all(db, 'SELECT id FROM lifts')).length,
    wait_states: states.length,
    generated_at: nowIso(now),
  };
}
