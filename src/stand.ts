import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';
import { Redis } from 'ioredis';
import { Kysely, MysqlDialect, sql, type MysqlPool } from 'kysely';
import { createPool } from 'mysql2';
import { loadConfig, type DbConfig } from '../vendor/ragemp/src/server/core/config';
import type { Db } from '../vendor/ragemp/src/server/core/db';
import type { Database } from '../vendor/ragemp/src/server/db/schema';
import { createMigrator } from '../vendor/ragemp/src/server/db/migrator';
import { declareTopology } from '../vendor/ragemp/src/server/modules/bridge/bridge.connection';
import { QUEUES } from '../vendor/ragemp/src/server/modules/bridge/bridge.messages';

export interface StandConfig {
  db: DbConfig;
  redisUrl: string;
  amqpUrl: string;
  /** The game server hard-codes 10 (core/db.ts); a knob here lets a run test other sizes. */
  dbPoolSize: number;
}

export interface Stand {
  db: Db;
  redis: Redis;
  amqpConnection: ChannelModel;
  channel: ConfirmChannel;
  close(): Promise<void>;
}

export const GAME_DB_POOL_SIZE = 10;

export function standConfigFromEnv(env: Record<string, string | undefined>, dbPoolSize: number): StandConfig {
  // The game's own loader validates DB_*, REDIS_URL and AMQP_URL exactly like the game server does.
  const config = loadConfig(env);
  if (!config.amqpUrl) throw new Error('Missing required env variable AMQP_URL');
  assertDisposableDatabase(config.db.database);
  return { db: config.db, redisUrl: config.redisUrl, amqpUrl: config.amqpUrl, dbPoolSize };
}

// The run deletes every row, so it refuses to touch a database that is not clearly a throwaway one.
export function assertDisposableDatabase(name: string): void {
  if (!/_(loadtest|test)$/.test(name)) {
    throw new Error(
      `Refusing to run: database "${name}" must end with _loadtest or _test (all its data is wiped)`,
    );
  }
}

// Same settings as the game's createDb (vendor/.../core/db.ts) except the pool size.
function createDb(config: DbConfig, poolSize: number): Db {
  const pool = createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionLimit: poolSize,
    charset: 'utf8mb4',
    timezone: 'Z',
  });
  pool.on('connection', (connection) => {
    connection.query("SET time_zone = '+00:00'");
  });
  return new Kysely<Database>({ dialect: new MysqlDialect({ pool: pool as unknown as MysqlPool }) });
}

export async function connectStand(config: StandConfig): Promise<Stand> {
  const db = createDb(config.db, config.dbPoolSize);
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
  const amqpConnection = await amqp.connect(config.amqpUrl);
  const channel = await amqpConnection.createConfirmChannel();
  await declareTopology(channel);
  return {
    db,
    redis,
    amqpConnection,
    channel,
    async close() {
      await channel.close().catch(() => undefined);
      await amqpConnection.close().catch(() => undefined);
      redis.disconnect();
      await db.destroy();
    },
  };
}

export async function migrate(db: Db): Promise<void> {
  const { error } = await createMigrator(db).migrateToLatest();
  if (error) throw error;
}

// Children first: foreign keys forbid deleting a parent row that still has children.
const TABLES_CHILDREN_FIRST = [
  'jail_sentences',
  'anticheat_alerts',
  'admin_audit',
  'bans',
  'money_transactions',
  'inventory_items',
  'characters',
  'accounts',
] as const;

/** Empties the game tables, the login-attempt counters and both bridge queues. */
export async function resetStand({ db, redis, channel }: Stand): Promise<void> {
  for (const table of TABLES_CHILDREN_FIRST) await db.deleteFrom(table).execute();
  // Ids start from 1 on every run, so runs are comparable.
  for (const table of ['characters', 'accounts', 'money_transactions'] as const) {
    await sql`ALTER TABLE ${sql.table(table)} AUTO_INCREMENT = 1`.execute(db);
  }

  // Only the keys this code path writes: the Redis database may be shared with something else.
  const stream = redis.scanStream({ match: 'auth:fail:*', count: 500 });
  for await (const keys of stream) {
    if ((keys as string[]).length > 0) await redis.del(...(keys as string[]));
  }

  await channel.purgeQueue(QUEUES.toBridge);
  await channel.purgeQueue(QUEUES.toGame);
}
