// Command-line helpers for database migrate, seed, and reset.

import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, migrate, all } from './lib/db.js';
import { seedDatabase } from './seed.js';

const command = process.argv[2] || 'seed';
const dbPath = process.env.DATABASE_PATH || './data/vrtiq.db';

if (command === 'reset') {
  if (dbPath !== ':memory:') {
    const absolute = path.resolve(process.cwd(), dbPath);
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(absolute + suffix)) fs.unlinkSync(absolute + suffix);
    }
  }
  const db = await openDatabase({ filename: dbPath });
  const summary = await seedDatabase(db);
  console.log('Database reset and seeded:', summary);
  await db.close();
} else if (command === 'migrate') {
  const db = await openDatabase({ filename: dbPath, runMigrations: false });
  const applied = await migrate(db);
  console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Database is already migrated.');
  if (process.argv.includes('--seed')) {
    console.log('Seeded:', await seedDatabase(db));
  }
  await db.close();
} else {
  const db = await openDatabase({ filename: dbPath });
  const summary = await seedDatabase(db);
  console.log('Seed complete (idempotent):', summary);
  console.log('Users:', await all(db, 'SELECT email, role, assigned_resort_id FROM users ORDER BY email'));
  await db.close();
}
