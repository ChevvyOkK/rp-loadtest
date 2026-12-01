import { sql } from 'kysely';
import { isDuplicateKeyError, type Db } from '../../core/db';
import type { AccountRecord, AccountStore, ActiveBan } from './auth.service';

export class AccountRepository implements AccountStore {
  constructor(private readonly db: Db) {}

  async findByLogin(login: string): Promise<AccountRecord | undefined> {
    const row = await this.db
      .selectFrom('accounts')
      .select(['id', 'login', 'password_hash', 'admin_level'])
      .where('login', '=', login)
      .executeTakeFirst();

    return (
      row && { id: row.id, login: row.login, passwordHash: row.password_hash, adminLevel: row.admin_level }
    );
  }

  // Insert-and-catch instead of "SELECT, then INSERT": two players registering the same login at once
  // would both pass the SELECT. The UNIQUE index makes the check atomic.
  async create(login: string, passwordHash: string): Promise<number | null> {
    try {
      const result = await this.db
        .insertInto('accounts')
        .values({ login, password_hash: passwordHash })
        .executeTakeFirstOrThrow();
      return Number(result.insertId);
    } catch (err) {
      if (isDuplicateKeyError(err)) return null;
      throw err;
    }
  }

  async touchLastLogin(id: number): Promise<void> {
    await this.db.updateTable('accounts').set({ last_login_at: new Date() }).where('id', '=', id).execute();
  }

  // The bans table belongs to the admin module, but checking it is part of logging in.
  async findActiveBan(accountId: number): Promise<ActiveBan | undefined> {
    const row = await this.db
      .selectFrom('bans')
      .select(['reason', 'expires_at'])
      .where('account_id', '=', accountId)
      .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', new Date())]))
      // Permanent first, then the one that ends last: that is the ban the player has to wait out.
      .orderBy(sql`expires_at IS NULL`, 'desc')
      .orderBy('expires_at', 'desc')
      .executeTakeFirst();

    return row && { reason: row.reason, expiresAt: row.expires_at };
  }
}
