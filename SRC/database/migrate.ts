// 26.11.25.2 09:56PM
/**
 * Migration runner.  npm run migrate            → migrate to latest
 *                    npm run migrate -- down    → roll back one migration
 */
import { Migrator } from 'kysely/migration';
import { loadEnv } from '../config/env.js';
import { createDb } from './db.js';
import { migrationProvider } from './migrations/index.js';

async function main(): Promise<void> {
  const cfg = loadEnv();
  const db = createDb(cfg.db);
  const migrator = new Migrator({ db, provider: migrationProvider, migrationTableName: 'schema_migrations', migrationLockTableName: 'schema_migrations_lock' });
  const direction = process.argv[2] === 'down' ? 'down' : 'latest';
  const { error, results } = direction === 'down' ? await migrator.migrateDown() : await migrator.migrateToLatest();
  for (const r of results ?? []) {
    console.log(`${r.status === 'Success' ? 'ok  ' : 'FAIL'} ${r.direction} ${r.migrationName}`);
  }
  await db.destroy();
  if (error) {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  } else if ((results ?? []).length === 0) {
    console.log('Nothing to migrate.');
  }
}

void main();
