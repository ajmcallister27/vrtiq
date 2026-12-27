import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { all, get, migrate, openDatabase, run, runInRollback, transaction } from '../../backend/server/lib/db.js';
import { seedDatabase } from '../../backend/server/seed.js';

const tempDirs = [];

function tempDbPath(name = 'test.db') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-libsql-unit-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('libSQL/Turso database driver', () => {
  it('uses the async libSQL path for an explicit file URL and applies all migrations', async () => {
    const db = await openDatabase({ url: `file:${tempDbPath()}`, runMigrations: true });
    expect(db.dialect).toBe('libsql');
    const migrations = await all(db, 'SELECT filename FROM schema_migrations ORDER BY filename');
    expect(migrations.map((row) => row.filename)).toEqual(['001_init.sql', '002_client_observation_id.sql', '003_snow_api.sql', '004_admin_analytics.sql', '005_lift_motion.sql', '006_open_lift_predictions.sql', '007_snow_measured.sql', '008_contact_messages.sql', '009_admin_access_connections.sql', '010_api_access.sql', '011_dual_queue_lines.sql', '012_resort_runs.sql', '013_queue_side_downhill_view.sql', '014_resort_lifts_and_magic_carpet.sql', '015_lift_facts_and_ride_times.sql', '016_manual_runs.sql', '017_accurate_lift_geofences.sql']);
    expect(await migrate(db)).toEqual([]);

    await run(db, 'INSERT INTO resorts (id, name, region, timezone, perimeter_polygon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', 'libsql-test', 'LibSQL Test', 'Test Region', 'UTC', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    const row = await get(db, 'SELECT id, name, is_active FROM resorts WHERE id = ?', 'libsql-test');
    expect(row).toEqual({ id: 'libsql-test', name: 'LibSQL Test', is_active: 1 });
    expect(await get(db, 'SELECT id FROM resorts WHERE id = ?', 'missing')).toBeUndefined();
    await db.close();
  });

  it('commits and rolls back async transactions and runInRollback', async () => {
    const db = await openDatabase({ url: `file:${tempDbPath()}`, runMigrations: true });

    const insertSql = 'INSERT INTO resorts (id, name, region, timezone, perimeter_polygon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)';
    const ts = '2026-01-01T00:00:00.000Z';
    await transaction(db, async (tx) => {
      await run(tx, insertSql, 'committed', 'Committed', '', 'UTC', '{}', ts, ts);
      const inside = await get(tx, 'SELECT id FROM resorts WHERE id = ?', 'committed');
      expect(inside.id).toBe('committed');
    });
    expect((await get(db, 'SELECT id FROM resorts WHERE id = ?', 'committed')).id).toBe('committed');

    await expect(transaction(db, async (tx) => {
      await run(tx, insertSql, 'rolled-back', 'Rolled Back', '', 'UTC', '{}', ts, ts);
      throw new Error('force rollback');
    })).rejects.toThrow('force rollback');
    expect(await get(db, 'SELECT id FROM resorts WHERE id = ?', 'rolled-back')).toBeUndefined();

    const preview = await runInRollback(db, async (tx) => {
      await run(tx, insertSql, 'preview-only', 'Preview Only', '', 'UTC', '{}', ts, ts);
      return get(tx, 'SELECT id FROM resorts WHERE id = ?', 'preview-only');
    });
    expect(preview.id).toBe('preview-only');
    expect(await get(db, 'SELECT id FROM resorts WHERE id = ?', 'preview-only')).toBeUndefined();

    await db.close();
  });

  it('migrates and seeds on the libSQL path, with idempotent re-seed', async () => {
    const db = await openDatabase({ url: `file:${tempDbPath()}`, runMigrations: true });
    const now = new Date();
    const first = await seedDatabase(db, { now });
    expect(first.resorts).toEqual(['alpental', 'snoqualmie-central', 'snoqualmie-west']);
    expect(first.lifts).toBe(13);
    const second = await seedDatabase(db, { now });
    expect(second.lifts).toBe(13);
    const users = await all(db, 'SELECT email FROM users ORDER BY email');
    expect(users).toHaveLength(3);
    expect((await get(db, 'SELECT COUNT(*) AS count FROM lifts')).count).toBe(13);
    expect((await get(db, 'SELECT COUNT(*) AS count FROM lift_connections')).count).toBe(1);
    expect((await get(db, "SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND access_level = 'super_admin'")).count).toBe(1);
    expect((await get(db, "SELECT COUNT(*) AS count FROM users WHERE role = 'resort_operator' AND access_level = 'manager'")).count).toBe(2);
    await db.close();
  });

  it('selects libSQL from TURSO_DATABASE_URL/TURSO_AUTH_TOKEN and rejects half-configured pairs', async () => {
    const previousUrl = process.env.TURSO_DATABASE_URL;
    const previousToken = process.env.TURSO_AUTH_TOKEN;
    try {
      process.env.TURSO_DATABASE_URL = 'file:/tmp/vrtiq-half-configured.db';
      delete process.env.TURSO_AUTH_TOKEN;
      expect(() => openDatabase()).toThrow(/TURSO_AUTH_TOKEN is missing/);

      delete process.env.TURSO_DATABASE_URL;
      process.env.TURSO_AUTH_TOKEN = 'token-only';
      expect(() => openDatabase()).toThrow(/TURSO_DATABASE_URL is missing/);

      const file = tempDbPath('env.db');
      process.env.TURSO_DATABASE_URL = `file:${file}`;
      process.env.TURSO_AUTH_TOKEN = 'test-token';
      const db = await openDatabase();
      expect(db.dialect).toBe('libsql');
      expect(db.target).toBe(`file:${file}`);
      expect((await get(db, 'SELECT 1 AS ok')).ok).toBe(1);
      await db.close();
    } finally {
      if (previousUrl === undefined) delete process.env.TURSO_DATABASE_URL;
      else process.env.TURSO_DATABASE_URL = previousUrl;
      if (previousToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
      else process.env.TURSO_AUTH_TOKEN = previousToken;
    }
  });
});
