// Database adapter for local SQLite and remote Turso libSQL.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

function normalizeParams(params) {
  return params.map((value) => (value === undefined ? null : value));
}

function isLibsql(db) {
  return Boolean(db && db.dialect === 'libsql');
}

function toPlainRow(row) {
  // libSQL rows are array-like objects with named columns. Copy only the
  // named columns into a normal object so callers and JSON output match the
  // node:sqlite shape.
  const plain = {};
  if (row && typeof row === 'object') {
    for (const [key, value] of Object.entries(row)) {
      if (/^\d+$/.test(key)) continue;
      plain[key] = typeof value === 'bigint' ? Number(value) : value;
    }
  }
  return plain;
}

function isThenable(value) {
  return Boolean(value) && typeof value.then === 'function';
}

export function all(db, sql, ...params) {
  if (isLibsql(db)) {
    return db.client.execute({ sql, args: normalizeParams(params) }).then((result) => result.rows.map(toPlainRow));
  }
  return db.prepare(sql).all(...normalizeParams(params));
}

export function get(db, sql, ...params) {
  if (isLibsql(db)) {
    return db.client.execute({ sql, args: normalizeParams(params) }).then((result) => (result.rows.length > 0 ? toPlainRow(result.rows[0]) : undefined));
  }
  return db.prepare(sql).get(...normalizeParams(params));
}

export function run(db, sql, ...params) {
  if (isLibsql(db)) {
    return db.client.execute({ sql, args: normalizeParams(params) }).then((result) => ({ changes: Number(result.rowsAffected || 0) }));
  }
  return db.prepare(sql).run(...normalizeParams(params));
}

/**
 * Execute many statements in one round trip on libSQL, or sequentially on
 * local SQLite. Each item is { sql, params }. Used by bulk seed inserts.
 */
export function batch(db, statements) {
  if (!Array.isArray(statements) || statements.length === 0) {
    return isLibsql(db) ? Promise.resolve() : undefined;
  }
  if (isLibsql(db)) {
    const list = statements.map((item) => ({ sql: item.sql, args: normalizeParams(item.params || []) }));
    if (typeof db.client.batch === 'function') {
      return db.client.batch(list).then(() => undefined);
    }
    return (async () => {
      for (const stmt of list) await db.client.execute(stmt);
    })();
  }
  for (const item of statements) {
    db.prepare(item.sql).run(...normalizeParams(item.params || []));
  }
  return undefined;
}

async function libsqlTransaction(db, fn) {
  const tx = await db.client.transaction('write');
  const txDb = { dialect: 'libsql', client: tx, transaction: true };
  try {
    const result = await fn(txDb);
    await tx.commit();
    return result;
  } catch (error) {
    try {
      await tx.rollback();
    } catch {
      // The transaction may already be closed; surface the original error.
    }
    throw error;
  } finally {
    try {
      tx.close();
    } catch {
      // Ignore close errors after commit/rollback.
    }
  }
}

export function transaction(db, fn) {
  if (isLibsql(db)) return libsqlTransaction(db, fn);
  db.exec('BEGIN IMMEDIATE');
  let result;
  try {
    result = fn(db);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (isThenable(result)) {
    return Promise.resolve(result).then(
      (value) => {
        db.exec('COMMIT');
        return value;
      },
      (error) => {
        try {
          db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure and surface the callback error.
        }
        throw error;
      }
    );
  }
  db.exec('COMMIT');
  return result;
}

async function libsqlInRollback(db, fn) {
  const tx = await db.client.transaction('write');
  const txDb = { dialect: 'libsql', client: tx, transaction: true };
  try {
    const result = await fn(txDb);
    await tx.rollback();
    return result;
  } catch (error) {
    try {
      await tx.rollback();
    } catch {
      // The transaction may already be closed; surface the original error.
    }
    throw error;
  } finally {
    try {
      tx.close();
    } catch {
      // Ignore close errors after rollback.
    }
  }
}

/**
 * Run work inside a SQLite savepoint and always roll it back. Used by preview
 * features (such as the simulator's staleness time-travel) that must compute
 * against live tables without changing them.
 */
export function runInRollback(db, fn) {
  if (isLibsql(db)) return libsqlInRollback(db, fn);
  const name = `vrtiq_preview_${Math.random().toString(36).slice(2, 10)}`;
  db.exec(`SAVEPOINT ${name}`);
  const rollback = () => {
    try {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
    } catch {
      // The savepoint is already gone; surface the original error.
    }
  };
  let result;
  try {
    result = fn(db);
  } catch (error) {
    rollback();
    throw error;
  }
  if (isThenable(result)) {
    return Promise.resolve(result).then(
      (value) => {
        rollback();
        return value;
      },
      (error) => {
        rollback();
        throw error;
      }
    );
  }
  rollback();
  return result;
}

function migrationFiles() {
  return fs.readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort();
}

async function migrateLibsql(db) {
  await db.client.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const appliedRows = await all(db, 'SELECT filename FROM schema_migrations');
  const applied = new Set(appliedRows.map((row) => row.filename));
  const files = migrationFiles();

  for (const filename of files) {
    if (applied.has(filename)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
    const tx = await db.client.transaction('write');
    try {
      await tx.executeMultiple(sql);
      await tx.execute({
        sql: 'INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)',
        args: [filename, new Date().toISOString()],
      });
      await tx.commit();
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        // The transaction may already be closed.
      }
      throw new Error(`Migration ${filename} failed: ${error.message}`);
    } finally {
      try {
        tx.close();
      } catch {
        // Ignore close errors after commit/rollback.
      }
    }
  }
  return files.filter((filename) => !applied.has(filename));
}

export function migrate(db, migrationsDir = MIGRATIONS_DIR) {
  if (isLibsql(db)) {
    if (migrationsDir !== MIGRATIONS_DIR) {
      throw new Error('Custom migration directories are supported only for local SQLite.');
    }
    return migrateLibsql(db);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(all(db, 'SELECT filename FROM schema_migrations').map((row) => row.filename));
  const files = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();

  for (const filename of files) {
    if (applied.has(filename)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, filename), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      run(db, 'INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)', filename, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${filename} failed: ${error.message}`);
    }
  }
  return files.filter((filename) => !applied.has(filename));
}

/**
 * Open the application database.
 *
 * - Explicit `filename` (or no Turso configuration) uses the local
 *   node:sqlite synchronous driver.
 * - `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` (or an explicit `url`) uses the
 *   libSQL client, which is asynchronous. Callers must `await` helpers on both
 *   paths (awaiting a synchronous value is safe in JavaScript).
 */
export function openDatabase({ filename, runMigrations = true, url = null, authToken = null } = {}) {
  const explicitFilename = filename !== undefined;
  const explicitUrl = typeof url === 'string' && url.trim() ? url.trim() : null;

  let libsqlUrl = null;
  let libsqlToken = null;
  if (!explicitFilename) {
    if (explicitUrl) {
      libsqlUrl = explicitUrl;
      libsqlToken = authToken ? String(authToken).trim() : null;
    } else {
      const envUrl = String(process.env.TURSO_DATABASE_URL || '').trim();
      const envToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
      if (envUrl && !envToken) {
        throw new Error('TURSO_DATABASE_URL is set but TURSO_AUTH_TOKEN is missing. Set both variables together.');
      }
      if (!envUrl && envToken) {
        throw new Error('TURSO_AUTH_TOKEN is set but TURSO_DATABASE_URL is missing. Set both variables together.');
      }
      if (envUrl) {
        libsqlUrl = envUrl;
        libsqlToken = envToken;
      }
    }
  }

  if (libsqlUrl) {
    const needsToken = /^(https?|libsql|wss?):/i.test(libsqlUrl);
    if (needsToken && !libsqlToken) {
      throw new Error('A libSQL auth token is required for remote TURSO_DATABASE_URL connections.');
    }
    const client = createClient({ url: libsqlUrl, authToken: libsqlToken || undefined });
    const remoteDb = {
      dialect: 'libsql',
      client,
      target: libsqlUrl,
      close() {
        return Promise.resolve(client.close());
      },
    };
    if (!runMigrations) return remoteDb;
    return migrate(remoteDb).then(() => remoteDb);
  }

  const localPath = explicitFilename ? filename : (process.env.DATABASE_PATH || './data/vrtiq.db');
  const isMemory = localPath === ':memory:' || localPath === '';
  let resolvedPath = localPath;
  if (!isMemory) {
    resolvedPath = path.resolve(process.cwd(), localPath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }
  // Load the built-in SQLite driver only for local files. Cloudflare Workers
  // use the remote libSQL path above and do not provide node:sqlite.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(isMemory ? ':memory:' : resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (!isMemory) {
    try {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA busy_timeout = 4000;');
    } catch {
      // WAL is best-effort for local SQLite files.
    }
  }
  if (runMigrations) migrate(db);
  return db;
}

export function parseJsonColumn(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
