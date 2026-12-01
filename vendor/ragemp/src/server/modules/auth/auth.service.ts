import {
  LOGIN_MAX_LENGTH,
  LOGIN_MIN_LENGTH,
  LOGIN_PATTERN,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  type AuthErrorCode,
} from '../../../shared/auth';
import type { PasswordHasher } from './auth.password';

export interface AccountRecord {
  id: number;
  login: string;
  passwordHash: string;
  adminLevel: number;
}

export interface ActiveBan {
  reason: string;
  /** null = permanent. */
  expiresAt: Date | null;
}

// Implemented by AccountRepository; tests pass an in-memory version.
export interface AccountStore {
  findByLogin(login: string): Promise<AccountRecord | undefined>;
  /** Returns null when the login is already taken. */
  create(login: string, passwordHash: string): Promise<number | null>;
  touchLastLogin(id: number): Promise<void>;
  findActiveBan(accountId: number): Promise<ActiveBan | undefined>;
}

// Implemented by RedisLoginAttempts.
export interface LoginAttempts {
  /** Seconds until the next attempt is allowed, 0 if allowed now. */
  retryAfter(login: string, ip: string): Promise<number>;
  registerFailure(login: string, ip: string): Promise<void>;
  reset(login: string): Promise<void>;
}

export interface Session {
  accountId: number;
  login: string;
  // Read once at login: admin rights are checked on every command without a database round trip.
  // A level change takes effect on the next login.
  adminLevel: number;
}

export type AuthResult =
  | { ok: true; session: Session }
  | { ok: false; error: AuthErrorCode; retryAfterSec?: number; ban?: ActiveBan };

export interface Credentials {
  login: string;
  password: string;
}

const fail = (error: AuthErrorCode): AuthResult => ({ ok: false, error });

export class AuthService {
  // Keyed by player id. In memory: a session lives exactly as long as the connection to this process.
  private readonly sessions = new Map<number, Session>();
  private readonly pending = new Set<number>();
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly accounts: AccountStore,
    private readonly attempts: LoginAttempts,
    private readonly passwords: PasswordHasher,
  ) {
    this.dummyHash = passwords.hash('timing-equalizer');
  }

  getSession(playerId: number): Session | undefined {
    return this.sessions.get(playerId);
  }

  async register(playerId: number, { login, password }: Credentials): Promise<AuthResult> {
    return this.exclusive(playerId, async () => {
      if (!isValidLogin(login)) return fail('invalid_login');
      if (!isValidPassword(password)) return fail('invalid_password');

      const accountId = await this.accounts.create(login, await this.passwords.hash(password));
      if (accountId === null) return fail('login_taken');

      return this.startSession(playerId, { accountId, login, adminLevel: 0 });
    });
  }

  async login(playerId: number, ip: string, { login, password }: Credentials): Promise<AuthResult> {
    return this.exclusive(playerId, async () => {
      // Checked before bcrypt: a locked-out brute force should not cost us CPU either.
      const retryAfterSec = await this.attempts.retryAfter(login, ip);
      if (retryAfterSec > 0) return { ok: false, error: 'too_many_attempts', retryAfterSec };

      const account = await this.accounts.findByLogin(login);
      // Unknown logins are compared against a dummy hash, so response time does not reveal
      // which logins exist.
      const passwordMatches = await this.passwords.verify(
        password,
        account?.passwordHash ?? (await this.dummyHash),
      );

      if (!account || !passwordMatches) {
        await this.attempts.registerFailure(login, ip);
        return fail('wrong_credentials');
      }

      await this.attempts.reset(login);

      // Checked only after the password: a ban (and its reason) is shown to the account owner, not to
      // anyone who types the login.
      const ban = await this.accounts.findActiveBan(account.id);
      if (ban) return { ok: false, error: 'banned', ban };

      const result = this.startSession(playerId, {
        accountId: account.id,
        login: account.login,
        adminLevel: account.adminLevel,
      });
      if (result.ok) await this.accounts.touchLastLogin(account.id);
      return result;
    });
  }

  logout(playerId: number): void {
    this.sessions.delete(playerId);
  }

  // Synchronous on purpose: the online check and sessions.set happen without an await in between,
  // so two concurrent logins into one account can't both pass the check.
  private startSession(playerId: number, session: Session): AuthResult {
    for (const active of this.sessions.values()) {
      if (active.accountId === session.accountId) return fail('already_online');
    }
    this.sessions.set(playerId, session);
    return { ok: true, session };
  }

  // One auth request per player at a time: otherwise two quick clicks could open two sessions.
  private async exclusive(playerId: number, action: () => Promise<AuthResult>): Promise<AuthResult> {
    if (this.sessions.has(playerId)) return fail('already_authenticated');
    if (this.pending.has(playerId)) return fail('busy');

    this.pending.add(playerId);
    try {
      return await action();
    } finally {
      this.pending.delete(playerId);
    }
  }
}

function isValidLogin(login: string): boolean {
  return login.length >= LOGIN_MIN_LENGTH && login.length <= LOGIN_MAX_LENGTH && LOGIN_PATTERN.test(login);
}

function isValidPassword(password: string): boolean {
  return password.length >= PASSWORD_MIN_LENGTH && Buffer.byteLength(password, 'utf8') <= PASSWORD_MAX_BYTES;
}
