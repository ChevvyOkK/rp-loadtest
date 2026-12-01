import type { Transaction } from 'kysely';
import { ITEM_KEYS, type InventorySlot, type ItemKey } from '../../../shared/items';
import type { Db } from '../../core/db';
import type { Database } from '../../db/schema';
import { lockCharacters } from '../character/money';
import type { InventoryStore, InventoryTx } from './inventory.service';

export class InventoryRepository implements InventoryStore {
  constructor(private readonly db: Db) {}

  list(characterId: number): Promise<InventorySlot[]> {
    return readSlots(this.db, characterId);
  }

  withLockedCharacters<T>(characterIds: number[], work: (tx: InventoryTx) => Promise<T>): Promise<T> {
    // READ COMMITTED instead of the default REPEATABLE READ:
    // - every SELECT reads the latest committed rows, so what we read after taking the lock is current;
    // - InnoDB takes no gap locks on reads, so transfers between unrelated players never block or
    //   deadlock each other on the index gap between two inventories.
    return this.db
      .transaction()
      .setIsolationLevel('read committed')
      .execute(async (trx) => {
        // The owners' rows are the lock for their inventories (an empty slot has no row to lock):
        // a second transaction touching any of these characters waits here until this one ends.
        await lockCharacters(trx, characterIds);
        return work(new SqlInventoryTx(trx));
      });
  }
}

// Only used inside withLockedCharacters, i.e. while the owners' rows are locked.
class SqlInventoryTx implements InventoryTx {
  constructor(private readonly trx: Transaction<Database>) {}

  getSlots(characterId: number): Promise<InventorySlot[]> {
    return readSlots(this.trx, characterId);
  }

  async setSlot(characterId: number, slot: number, itemKey: ItemKey, quantity: number): Promise<void> {
    if (quantity === 0) {
      await this.trx
        .deleteFrom('inventory_items')
        .where('character_id', '=', characterId)
        .where('slot', '=', slot)
        .execute();
      return;
    }

    // UPDATE, then INSERT only if there was no row. Not INSERT ... ON DUPLICATE KEY UPDATE: its duplicate
    // check takes a next-key (gap) lock even in READ COMMITTED, which could again make transfers of
    // unrelated players wait on each other. mysql2 counts matched rows (FOUND_ROWS), not changed ones.
    const { numUpdatedRows } = await this.trx
      .updateTable('inventory_items')
      .set({ item_key: itemKey, quantity })
      .where('character_id', '=', characterId)
      .where('slot', '=', slot)
      .executeTakeFirstOrThrow();
    if (numUpdatedRows > 0n) return;

    await this.trx
      .insertInto('inventory_items')
      .values({ character_id: characterId, slot, item_key: itemKey, quantity })
      .execute();
  }
}

async function readSlots(db: Db | Transaction<Database>, characterId: number): Promise<InventorySlot[]> {
  const rows = await db
    .selectFrom('inventory_items')
    .select(['slot', 'item_key', 'quantity'])
    .where('character_id', '=', characterId)
    .orderBy('slot')
    .execute();
  return rows.map((row) => ({ slot: row.slot, itemKey: toItemKey(row.item_key), quantity: row.quantity }));
}

// Only our code writes item_key, but an item removed from the catalog must fail loudly, not
// reach the game as an unknown item.
function toItemKey(value: string): ItemKey {
  if (!(ITEM_KEYS as readonly string[]).includes(value)) {
    throw new Error(`Unknown item key in database: ${value}`);
  }
  return value as ItemKey;
}
