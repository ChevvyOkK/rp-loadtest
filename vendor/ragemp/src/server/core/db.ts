import { Kysely, MysqlDialect, type MysqlPool } from 'kysely';
import { createPool } from 'mysql2';
import type { Database } from '../db/schema';
import type { DbConfig } from './config';

export type Db = Kysely<Database>;

export function createDb(config: DbConfig): Db {
  const pool = createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionLimit: 10,
    charset: 'utf8mb4',
    // JS Date <-> DATETIME conversion in UTC regardless of the host's timezone.
    timezone: 'Z',
  });
  // Same for SQL-side defaults like CURRENT_TIMESTAMP.
  pool.on('connection', (connection) => {
    connection.query("SET time_zone = '+00:00'");
  });

  // Runtime API matches; only the typings drifted: Kysely 0.27 (pinned for Node 14) predates the
  // stricter overloads in mysql2 >= 3.14.5, which we need for its security fixes.
  return new Kysely<Database>({ dialect: new MysqlDialect({ pool: pool as unknown as MysqlPool }) });
}

// MariaDB error 1062: an INSERT violated a UNIQUE index. Pass `index` when a table has several.
export function isDuplicateKeyError(err: unknown, index?: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code, sqlMessage } = err as { code?: unknown; sqlMessage?: unknown };
  if (code !== 'ER_DUP_ENTRY') return false;
  // The message ends with the index name: "Duplicate entry '...' for key 'characters_name_unique'".
  return index === undefined || (typeof sqlMessage === 'string' && sqlMessage.endsWith(`${index}'`));
}
