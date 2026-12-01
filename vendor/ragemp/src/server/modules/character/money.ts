import type { Transaction } from 'kysely';
import type { Db } from '../../core/db';
import type { Database } from '../../db/schema';
import type { Balance, MoneyChange } from './character.service';

// Every balance change in the game goes through this file.

/**
 * Locks the given characters' rows until the transaction ends, always in ascending id order, so two
 * transactions touching the same pair of players wait for each other instead of deadlocking.
 * The character row is the lock for everything the character owns: money and inventory.
 */
export async function lockCharacters(trx: Transaction<Database>, characterIds: number[]): Promise<void> {
  const ids = [...new Set(characterIds)].sort((a, b) => a - b);
  await trx.selectFrom('characters').select('id').where('id', 'in', ids).orderBy('id').forUpdate().execute();
}

/**
 * Applies one change and appends it to the ledger. Returns null when a debit isn't covered.
 * Must run inside the caller's transaction, so the change, the ledger row and anything else the
 * caller writes (an admin audit record, the other side of a transfer) commit or roll back together.
 */
export async function changeMoney(trx: Transaction<Database>, change: MoneyChange): Promise<Balance | null> {
  const { characterId, kind, amount } = change;

  // Relative update: the database adds to whatever the balance is at this moment, so concurrent
  // changes never overwrite each other. For a debit the coverage check is part of the same statement.
  const result = await trx
    .updateTable('characters')
    .set((eb) => (kind === 'cash' ? { cash: eb('cash', '+', amount) } : { bank: eb('bank', '+', amount) }))
    .where('id', '=', characterId)
    .where(kind, '>=', Math.max(-amount, 0))
    .executeTakeFirstOrThrow();

  if (result.numUpdatedRows === 0n) {
    if (amount > 0) throw new Error(`Character ${characterId} not found`);
    return null;
  }

  // The UPDATE holds the row lock until commit, so this reads exactly our own result.
  const balance = await trx
    .selectFrom('characters')
    .select(['cash', 'bank'])
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();

  await trx
    .insertInto('money_transactions')
    .values({
      character_id: characterId,
      kind,
      amount,
      balance_after: balance[kind],
      reason: change.reason,
      counterparty_character_id: change.counterpartyId ?? null,
    })
    .execute();

  return balance;
}

class InsufficientFunds extends Error {}

/**
 * Applies several changes as one unit (a transfer, a deposit): all of them or none.
 * Returns the resulting balance of every character involved, or null if any debit wasn't covered.
 */
export async function applyMoneyChanges(
  db: Db,
  changes: MoneyChange[],
): Promise<Map<number, Balance> | null> {
  try {
    return await db.transaction().execute(async (trx) => {
      await lockCharacters(
        trx,
        changes.map((change) => change.characterId),
      );
      const balances = new Map<number, Balance>();
      for (const change of changes) {
        const balance = await changeMoney(trx, change);
        // Throwing rolls back the changes already applied in this transaction.
        if (!balance) throw new InsufficientFunds();
        balances.set(change.characterId, balance);
      }
      return balances;
    });
  } catch (err) {
    if (err instanceof InsufficientFunds) return null;
    throw err;
  }
}
