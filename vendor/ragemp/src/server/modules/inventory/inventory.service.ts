import {
  INVENTORY_SLOTS,
  ITEMS,
  type InventoryErrorCode,
  type InventorySlot,
  type ItemKey,
} from '../../../shared/items';

// Reads and writes inside one database transaction (see InventoryStore.withLockedCharacters).
export interface InventoryTx {
  getSlots(characterId: number): Promise<InventorySlot[]>;
  /** Quantity 0 empties the slot. */
  setSlot(characterId: number, slot: number, itemKey: ItemKey, quantity: number): Promise<void>;
}

// Implemented by InventoryRepository; tests pass an in-memory version.
export interface InventoryStore {
  list(characterId: number): Promise<InventorySlot[]>;
  /**
   * Runs `work` in a transaction that first locks the given characters' rows. Every inventory change
   * goes through here, so two changes of the same inventory never interleave.
   */
  withLockedCharacters<T>(characterIds: number[], work: (tx: InventoryTx) => Promise<T>): Promise<T>;
}

type Fail = { ok: false; error: InventoryErrorCode };
export type UseResult = { ok: true; itemKey: ItemKey; heal: number } | Fail;
export type MoveResult = { ok: true; itemKey: ItemKey; quantity: number } | Fail;
export type SlotMoveResult = { ok: true } | Fail;

const fail = (error: InventoryErrorCode): Fail => ({ ok: false, error });

export const STARTING_KIT: Array<{ itemKey: ItemKey; quantity: number }> = [
  { itemKey: 'phone', quantity: 1 },
  { itemKey: 'water', quantity: 3 },
  { itemKey: 'burger', quantity: 2 },
  { itemKey: 'medkit', quantity: 1 },
];

export class InventoryService {
  constructor(private readonly store: InventoryStore) {}

  list(characterId: number): Promise<InventorySlot[]> {
    return this.store.list(characterId);
  }

  use(characterId: number, slot: number): Promise<UseResult> {
    return this.store.withLockedCharacters([characterId], async (tx) => {
      const stack = findSlot(await tx.getSlots(characterId), slot);
      if (!stack) return fail('empty_slot');

      const { heal } = ITEMS[stack.itemKey];
      if (heal === undefined) return fail('not_usable');

      await tx.setSlot(characterId, slot, stack.itemKey, stack.quantity - 1);
      return { ok: true, itemKey: stack.itemKey, heal };
    });
  }

  drop(characterId: number, slot: number, quantity: number): Promise<MoveResult> {
    return this.store.withLockedCharacters([characterId], async (tx) => {
      const stack = findSlot(await tx.getSlots(characterId), slot);
      if (!stack) return fail('empty_slot');
      if (stack.quantity < quantity) return fail('not_enough');

      await tx.setSlot(characterId, slot, stack.itemKey, stack.quantity - quantity);
      return { ok: true, itemKey: stack.itemKey, quantity };
    });
  }

  // Both inventories are locked for the whole transfer: the check "does the giver still have it"
  // and the write happen with nobody else able to touch either side.
  async give(
    fromCharacterId: number,
    toCharacterId: number,
    slot: number,
    quantity: number,
  ): Promise<MoveResult> {
    // Giving to yourself would read and write the same inventory as both sides of the transfer.
    if (fromCharacterId === toCharacterId) return fail('invalid_target');

    return this.store.withLockedCharacters([fromCharacterId, toCharacterId], async (tx) => {
      const stack = findSlot(await tx.getSlots(fromCharacterId), slot);
      if (!stack) return fail('empty_slot');
      if (stack.quantity < quantity) return fail('not_enough');

      const writes = planAdd(await tx.getSlots(toCharacterId), stack.itemKey, quantity);
      if (!writes) return fail('target_full');

      await tx.setSlot(fromCharacterId, slot, stack.itemKey, stack.quantity - quantity);
      for (const write of writes) await tx.setSlot(toCharacterId, write.slot, write.itemKey, write.quantity);
      return { ok: true, itemKey: stack.itemKey, quantity };
    });
  }

  /**
   * Drag & drop between slots: into an empty slot the stack moves, onto the same item the stacks
   * merge up to maxStack (the rest stays where it was), onto another item they swap places.
   */
  move(characterId: number, fromSlot: number, toSlot: number): Promise<SlotMoveResult> {
    return this.store.withLockedCharacters([characterId], async (tx) => {
      const slots = await tx.getSlots(characterId);
      const source = findSlot(slots, fromSlot);
      if (!source) return fail('empty_slot');
      if (fromSlot === toSlot) return { ok: true };

      const target = findSlot(slots, toSlot);
      if (!target) {
        await tx.setSlot(characterId, toSlot, source.itemKey, source.quantity);
        await tx.setSlot(characterId, fromSlot, source.itemKey, 0);
      } else if (target.itemKey === source.itemKey) {
        const moved = Math.min(ITEMS[source.itemKey].maxStack - target.quantity, source.quantity);
        if (moved > 0) {
          await tx.setSlot(characterId, toSlot, target.itemKey, target.quantity + moved);
          await tx.setSlot(characterId, fromSlot, source.itemKey, source.quantity - moved);
        }
      } else {
        await tx.setSlot(characterId, toSlot, source.itemKey, source.quantity);
        await tx.setSlot(characterId, fromSlot, target.itemKey, target.quantity);
      }
      return { ok: true };
    });
  }

  grantStartingKit(characterId: number): Promise<void> {
    return this.store.withLockedCharacters([characterId], async (tx) => {
      for (const { itemKey, quantity } of STARTING_KIT) {
        const writes = planAdd(await tx.getSlots(characterId), itemKey, quantity);
        // A fresh character always has room; failing loudly beats silently granting half a kit.
        if (!writes) throw new Error(`Starting kit does not fit into inventory of character ${characterId}`);
        for (const write of writes) await tx.setSlot(characterId, write.slot, write.itemKey, write.quantity);
      }
    });
  }
}

function findSlot(slots: InventorySlot[], slot: number): InventorySlot | undefined {
  return slots.find((stack) => stack.slot === slot);
}

/**
 * Where `quantity` of `itemKey` would go: existing stacks are topped up first, then free slots are
 * taken from the lowest number. Returns the resulting slots, or null when it doesn't all fit
 * (all or nothing: a transfer never splits into "some given, some lost").
 */
export function planAdd(slots: InventorySlot[], itemKey: ItemKey, quantity: number): InventorySlot[] | null {
  const { maxStack } = ITEMS[itemKey];
  const writes: InventorySlot[] = [];
  let left = quantity;

  for (const stack of slots) {
    if (left === 0) break;
    if (stack.itemKey !== itemKey || stack.quantity >= maxStack) continue;
    const added = Math.min(maxStack - stack.quantity, left);
    writes.push({ ...stack, quantity: stack.quantity + added });
    left -= added;
  }

  const taken = new Set(slots.map((stack) => stack.slot));
  for (let slot = 0; slot < INVENTORY_SLOTS && left > 0; slot++) {
    if (taken.has(slot)) continue;
    const added = Math.min(maxStack, left);
    writes.push({ slot, itemKey, quantity: added });
    left -= added;
  }

  return left === 0 ? writes : null;
}
