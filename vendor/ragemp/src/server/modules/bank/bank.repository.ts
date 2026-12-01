import type { LedgerEntry, MoneyReason } from '../../../shared/bank';
import type { Db } from '../../core/db';
import type { Balance, MoneyChange } from '../character/character.service';
import { applyMoneyChanges } from '../character/money';
import type { BankStore } from './bank.service';

export class BankRepository implements BankStore {
  constructor(private readonly db: Db) {}

  applyMoneyChanges(changes: MoneyChange[]): Promise<Map<number, Balance> | null> {
    return applyMoneyChanges(this.db, changes);
  }

  // Served by the characters_name_unique index; the collation makes it case-insensitive.
  async findCharacterIdByName(firstName: string, lastName: string): Promise<number | undefined> {
    const row = await this.db
      .selectFrom('characters')
      .select('id')
      .where('first_name', '=', firstName)
      .where('last_name', '=', lastName)
      .executeTakeFirst();
    return row?.id;
  }

  async history(characterId: number, limit: number): Promise<LedgerEntry[]> {
    const rows = await this.db
      .selectFrom('money_transactions as mt')
      .leftJoin('characters as c', 'c.id', 'mt.counterparty_character_id')
      .select([
        'mt.id',
        'mt.kind',
        'mt.amount',
        'mt.balance_after',
        'mt.reason',
        'mt.created_at',
        'c.first_name',
        'c.last_name',
      ])
      .where('mt.character_id', '=', characterId)
      // Ids grow with time, and ordering by the primary key needs no sort step.
      .orderBy('mt.id', 'desc')
      .limit(limit)
      .execute();

    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      amount: row.amount,
      balanceAfter: row.balance_after,
      // Only changeMoney() writes this column, always with a MoneyReason.
      reason: row.reason as MoneyReason,
      counterpartyName: row.first_name && row.last_name ? `${row.first_name} ${row.last_name}` : null,
      createdAt: row.created_at.toISOString(),
    }));
  }
}
