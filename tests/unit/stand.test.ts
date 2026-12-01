import { describe, expect, it } from 'vitest';
import { assertDisposableDatabase, standConfigFromEnv } from '../../src/stand';

const env = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_NAME: 'ragemp_loadtest',
  DB_USER: 'u',
  DB_PASSWORD: 'p',
  REDIS_URL: 'redis://127.0.0.1:6379',
  AMQP_URL: 'amqp://127.0.0.1',
};

describe('stand config', () => {
  it('accepts disposable database names only', () => {
    expect(() => assertDisposableDatabase('ragemp_loadtest')).not.toThrow();
    expect(() => assertDisposableDatabase('ragemp_test')).not.toThrow();
    expect(() => assertDisposableDatabase('ragemp')).toThrow(/Refusing to run/);
    expect(() => assertDisposableDatabase('loadtest_prod')).toThrow(/Refusing to run/);
  });

  it('reads the connection from env like the game server does', () => {
    const config = standConfigFromEnv(env, 25);
    expect(config).toMatchObject({ dbPoolSize: 25, amqpUrl: 'amqp://127.0.0.1' });
    expect(config.db.port).toBe(3306);
  });

  it('requires the broker and refuses a production database', () => {
    expect(() => standConfigFromEnv({ ...env, AMQP_URL: undefined }, 10)).toThrow(/AMQP_URL/);
    expect(() => standConfigFromEnv({ ...env, DB_NAME: 'ragemp' }, 10)).toThrow(/Refusing to run/);
  });
});
