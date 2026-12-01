import { isLogLevel, type LogLevel } from './logger';

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export interface Config {
  db: DbConfig;
  redisUrl: string;
  /** Unset = the Discord bridge is disabled and the game runs without it. */
  amqpUrl?: string;
  logLevel: LogLevel;
}

type Env = Record<string, string | undefined>;

// Takes env as an argument instead of reading process.env so it can be tested without globals.
export function loadConfig(env: Env): Config {
  return {
    db: {
      host: required(env, 'DB_HOST'),
      port: port(env, 'DB_PORT'),
      database: required(env, 'DB_NAME'),
      user: required(env, 'DB_USER'),
      password: required(env, 'DB_PASSWORD'),
    },
    redisUrl: required(env, 'REDIS_URL'),
    amqpUrl: amqpUrl(env, 'AMQP_URL'),
    logLevel: logLevel(env, 'LOG_LEVEL'),
  };
}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required env variable ${name}`);
  return value;
}

function port(env: Env, name: string): number {
  const raw = required(env, name);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Env variable ${name} must be a port number, got "${raw}"`);
  }
  return value;
}

function logLevel(env: Env, name: string): LogLevel {
  const raw = env[name]?.trim();
  if (!raw) return 'info';
  if (!isLogLevel(raw)) throw new Error(`Env variable ${name} must be debug|info|warn|error, got "${raw}"`);
  return raw;
}

function amqpUrl(env: Env, name: string): string | undefined {
  const raw = env[name]?.trim();
  if (!raw) return undefined;
  if (!/^amqps?:\/\//.test(raw)) throw new Error(`Env variable ${name} must start with amqp:// or amqps://`);
  return raw;
}
