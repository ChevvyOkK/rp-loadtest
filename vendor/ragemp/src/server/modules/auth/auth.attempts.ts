import type Redis from 'ioredis';
import type { LoginAttempts } from './auth.service';

const WINDOW_SEC = 15 * 60;
const MAX_FAILURES_PER_LOGIN = 5;
// Higher than per-login: many real players share one IP behind mobile carrier NAT.
const MAX_FAILURES_PER_IP = 30;

// Redis, not memory: the counter must survive a reconnect (otherwise reconnecting resets it) and a
// server restart, and expire on its own (TTL) without any cleanup code.
export class RedisLoginAttempts implements LoginAttempts {
  constructor(private readonly redis: Redis) {}

  async retryAfter(login: string, ip: string): Promise<number> {
    const loginKey = keyForLogin(login);
    const ipKey = keyForIp(ip);
    const [loginFailures, ipFailures] = await this.redis.mget(loginKey, ipKey);

    let lockedKey: string | null = null;
    if (Number(loginFailures) >= MAX_FAILURES_PER_LOGIN) lockedKey = loginKey;
    else if (Number(ipFailures) >= MAX_FAILURES_PER_IP) lockedKey = ipKey;
    if (lockedKey === null) return 0;

    // The key may expire between MGET and TTL; -2 (no key) then means "allowed".
    return Math.max(await this.redis.ttl(lockedKey), 0);
  }

  async registerFailure(login: string, ip: string): Promise<void> {
    // EXPIRE ... NX sets the TTL only on the first failure, so the window is not extended by each
    // new failure. MULTI makes INCR and EXPIRE atomic: no counter without a TTL if we crash between them.
    await this.redis
      .multi()
      .incr(keyForLogin(login))
      .expire(keyForLogin(login), WINDOW_SEC, 'NX')
      .incr(keyForIp(ip))
      .expire(keyForIp(ip), WINDOW_SEC, 'NX')
      .exec();
  }

  async reset(login: string): Promise<void> {
    await this.redis.del(keyForLogin(login));
  }
}

// Lowercased because logins are case-insensitive in the database.
const keyForLogin = (login: string): string => `auth:fail:login:${login.toLowerCase()}`;
const keyForIp = (ip: string): string => `auth:fail:ip:${ip}`;
