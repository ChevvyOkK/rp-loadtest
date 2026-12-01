import Redis from 'ioredis';
import { createLogger } from './logger';

const log = createLogger('redis');

export function createRedis(url: string): Redis {
  const redis = new Redis(url, {
    // Connect explicitly in bootstrap so a dead Redis fails startup instead of queueing commands forever.
    lazyConnect: true,
    maxRetriesPerRequest: 3,
  });
  // Without a listener ioredis prints every reconnect error as an unhandled 'error' event.
  redis.on('error', (err: Error) => log.error(err.message));
  return redis;
}
