// Item catalog. Lives in code, not in a table: item behaviour (what "use" does) is code anyway,
// and the catalog changes together with it in one reviewed commit.

export interface ItemDefinition {
  name: string;
  maxStack: number;
  /** Health restored on use; items without it can't be used. */
  heal?: number;
}

export const ITEM_KEYS = ['water', 'burger', 'medkit', 'phone'] as const;
export type ItemKey = (typeof ITEM_KEYS)[number];

export const ITEMS: Record<ItemKey, ItemDefinition> = {
  water: { name: 'Вода', maxStack: 10, heal: 10 },
  burger: { name: 'Бургер', maxStack: 5, heal: 25 },
  medkit: { name: 'Аптечка', maxStack: 3, heal: 60 },
  phone: { name: 'Телефон', maxStack: 1 },
};

export const INVENTORY_SLOTS = 20;
/** Max distance, in metres, between players for a hand-to-hand transfer. */
export const GIVE_DISTANCE = 3;

export interface InventorySlot {
  slot: number;
  itemKey: ItemKey;
  quantity: number;
}

export interface NearbyPlayer {
  id: number;
  name: string;
}

/** Server -> UI payload. */
export interface InventoryView {
  slots: InventorySlot[];
  nearby: NearbyPlayer[];
}

export type InventoryErrorCode =
  'empty_slot' | 'not_enough' | 'not_usable' | 'target_full' | 'invalid_target';
