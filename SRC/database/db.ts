// 26.12.15.6 07:26PM
/** MariaDB connection through Kysely + mysql2. */
import { CompiledQuery, Kysely, MysqlDialect } from 'kysely';
import { createPool } from 'mysql2';
import type { EnvConfig } from '../config/env.js';

// Rows are typed by the stores that read them, not here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = Record<string, any>;

export function createDb(cfg: EnvConfig['db']): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new MysqlDialect({
      pool: createPool({
        host: cfg.host,
        port: cfg.port,
        database: cfg.name,
        user: cfg.user,
        password: cfg.password,
        charset: 'utf8mb4_unicode_ci',
        timezone: 'Z', // all DATETIMEs are UTC
        connectionLimit: 10,
        supportBigNumbers: true,
        dateStrings: false,
        // MariaDB 11 flags JSON columns and mysql2 would auto-parse them - except that a JSON
        // *string* value ("00:00") then arrives unwrapped and is indistinguishable from text.
        // Always receive JSON as text and parse it in one place (sql-store.ts).
        jsonStrings: true,
      }),
      // The app writes UTC; make the server's own defaults (CURRENT_TIMESTAMP, UTC_TIMESTAMP
      // comparisons) agree, whatever time zone the database host runs in.
      onCreateConnection: async (conn) => {
        await conn.executeQuery(CompiledQuery.raw("SET time_zone = '+00:00'"));
      },
    }),
  });
}
