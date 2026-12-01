import type { MoneyReason } from '../vendor/ragemp/src/shared/bank';
import { INVENTORY_SLOTS, ITEM_KEYS, type ItemKey } from '../vendor/ragemp/src/shared/items';
import type { Db } from '../vendor/ragemp/src/server/core/db';
import { RedisLoginAttempts } from '../vendor/ragemp/src/server/modules/auth/auth.attempts';
import { AccountRepository } from '../vendor/ragemp/src/server/modules/auth/auth.repository';
import { AuthService } from '../vendor/ragemp/src/server/modules/auth/auth.service';
import { BankRepository } from '../vendor/ragemp/src/server/modules/bank/bank.repository';
import { BankService } from '../vendor/ragemp/src/server/modules/bank/bank.service';
import {
  QUEUES,
  createMessage,
  newMessageId,
} from '../vendor/ragemp/src/server/modules/bridge/bridge.messages';
import { CharacterRepository } from '../vendor/ragemp/src/server/modules/character/character.repository';
import { CharacterService } from '../vendor/ragemp/src/server/modules/character/character.service';
import { applyMoneyChanges } from '../vendor/ragemp/src/server/modules/character/money';
import { InventoryRepository } from '../vendor/ragemp/src/server/modules/inventory/inventory.repository';
import { InventoryService, planAdd } from '../vendor/ragemp/src/server/modules/inventory/inventory.service';
import { createHasher, type HasherKind } from './hasher';
import { intInRange } from './random';
import type { ActionHandler, ActionOutcome } from './runner';
import { PLAYER_PASSWORD, type SeededPlayer } from './seed';
import type { ActionName } from './scenario';
import type { Stand } from './stand';

export interface LoadPlayer extends SeededPlayer {
  /** What RAGE MP would call player.id: the key of the in-memory sessions. */
  playerId: number;
  ip: string;
}

/**
 * What the clients believe they spent. The invariant check compares it with the ledger and the
 * inventory in the database: two independent records of the same thing.
 */
export interface Tally {
  cashSpent: number;
  itemsBought: Record<ItemKey, number>;
}

// The game has no shop yet. The prices live here, and the purchase is built from the same primitives
// the game uses (applyMoneyChanges for the money, InventoryRepository for the item).
export const SHOP_PRICES: Record<ItemKey, number> = { water: 20, burger: 35, medkit: 150, phone: 500 };
// MoneyReason is a closed union in the game; a shop would extend it. The column is a plain varchar.
const SHOP_PURCHASE = 'shop_purchase' as MoneyReason;
const SHOP_REFUND = 'shop_refund' as MoneyReason;

const OK: ActionOutcome = { status: 'ok' };
const rejected = (reason: string): ActionOutcome => ({ status: 'rejected', reason });
const fromResult = (result: { ok: true } | { ok: false; error: string }): ActionOutcome =>
  result.ok ? OK : rejected(result.error);

export interface World {
  players: LoadPlayer[];
  tally: Tally;
  login(player: LoadPlayer): Promise<ActionOutcome>;
  logout(player: LoadPlayer): void;
  actions: Record<ActionName, ActionHandler<LoadPlayer>>;
  close(): Promise<void>;
}

export async function createWorld(
  stand: Stand,
  seeded: SeededPlayer[],
  bcryptRounds: number,
  hasherKind: HasherKind,
): Promise<World> {
  const { db } = stand;
  // One instance of each service for all players, like the single game server process.
  const characters = new CharacterService(new CharacterRepository(db));
  const hasher = createHasher(hasherKind, bcryptRounds);
  const auth = new AuthService(new AccountRepository(db), new RedisLoginAttempts(stand.redis), hasher);
  const bank = new BankService(new BankRepository(db), characters);
  const inventoryStore = new InventoryRepository(db);
  const inventory = new InventoryService(inventoryStore);

  const players = seeded.map((p, i): LoadPlayer => ({
    ...p,
    playerId: i + 1,
    ip: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`,
  }));
  const tally: Tally = { cashSpent: 0, itemsBought: { water: 0, burger: 0, medkit: 0, phone: 0 } };

  // Nothing reads the queue in this run (the Discord bot would), so it is drained: otherwise the
  // broker's memory grows and the report action would measure a broker that is filling up.
  const drain = await stand.amqpConnection.createChannel();
  await drain.consume(QUEUES.toBridge, () => undefined, { noAck: true });

  const otherPlayer = (player: LoadPlayer, rng: () => number): LoadPlayer => {
    const offset = 1 + Math.floor(rng() * (players.length - 1));
    return players[(player.playerId - 1 + offset) % players.length]!;
  };

  const login = async (player: LoadPlayer): Promise<ActionOutcome> => {
    const result = await auth.login(player.playerId, player.ip, {
      login: player.login,
      password: PLAYER_PASSWORD,
    });
    if (!result.ok) return rejected(result.error);
    const character = await characters.load(player.playerId, result.session.accountId);
    if (!character) throw new Error(`Account ${player.login} has no character`);
    return OK;
  };

  const actions: World['actions'] = {
    async transfer(player, step, rng) {
      const target = otherPlayer(player, rng);
      const amount = intInRange(rng, step.amount);
      return fromResult(await bank.transfer(player.characterId, target.firstName, target.lastName, amount));
    },
    async deposit(player, step, rng) {
      return fromResult(await bank.deposit(player.characterId, intInRange(rng, step.amount)));
    },
    async withdraw(player, step, rng) {
      return fromResult(await bank.withdraw(player.characterId, intInRange(rng, step.amount)));
    },
    async shop_buy(player, step) {
      return buy(db, inventoryStore, tally, player.characterId, step.item);
    },
    async inventory_move(player, _step, rng) {
      const from = intInRange(rng, { min: 0, max: 5 });
      const to = intInRange(rng, { min: 0, max: INVENTORY_SLOTS - 1 });
      return fromResult(await inventory.move(player.characterId, from, to));
    },
    async inventory_give(player, _step, rng) {
      const target = otherPlayer(player, rng);
      const slot = intInRange(rng, { min: 0, max: 5 });
      return fromResult(await inventory.give(player.characterId, target.characterId, slot, 1));
    },
    async history(player) {
      await bank.history(player.characterId);
      return OK;
    },
    async report(player) {
      const message = createMessage(
        'report.created',
        {
          accountId: player.accountId,
          characterId: player.characterId,
          playerName: `${player.firstName} ${player.lastName}`,
          text: 'Load test report',
        },
        newMessageId(),
        new Date(),
      );
      // The same publish the game does: persistent message on a confirm channel, resolved on the ack.
      await new Promise<void>((resolve, reject) => {
        stand.channel.sendToQueue(
          QUEUES.toBridge,
          Buffer.from(JSON.stringify(message)),
          { persistent: true, contentType: 'application/json', messageId: message.id },
          (err) => (err ? reject(err) : resolve()),
        );
      });
      return OK;
    },
    async relogin(player) {
      // What a disconnect and reconnect cost: save the character, drop the session, log in again.
      const character = characters.get(player.playerId);
      if (character) {
        await characters.saveAndUnload(player.playerId, {
          position: character.position,
          health: character.health,
        });
      }
      auth.logout(player.playerId);
      return login(player);
    },
  };

  return {
    players,
    tally,
    login,
    logout: (player) => auth.logout(player.playerId),
    actions,
    close: async () => {
      await drain.close();
      await hasher.close();
    },
  };
}

async function buy(
  db: Db,
  inventory: InventoryRepository,
  tally: Tally,
  characterId: number,
  item: ItemKey,
): Promise<ActionOutcome> {
  if (!ITEM_KEYS.includes(item)) throw new Error(`Unknown item ${item}`);
  const price = SHOP_PRICES[item];

  const paid = await applyMoneyChanges(db, [
    { characterId, kind: 'cash', amount: -price, reason: SHOP_PURCHASE },
  ]);
  if (!paid) return rejected('insufficient_funds');

  // The money was taken in its own transaction: whatever goes wrong with the item, give it back,
  // so a full inventory or a deadlock victim does not leave the player paid-for nothing.
  const refund = (): Promise<unknown> =>
    applyMoneyChanges(db, [{ characterId, kind: 'cash', amount: price, reason: SHOP_REFUND }]);

  let added: boolean;
  try {
    added = await inventory.withLockedCharacters([characterId], async (tx) => {
      const writes = planAdd(await tx.getSlots(characterId), item, 1);
      if (!writes) return false;
      for (const write of writes) await tx.setSlot(characterId, write.slot, write.itemKey, write.quantity);
      return true;
    });
  } catch (err) {
    await refund();
    throw err;
  }

  if (!added) {
    await refund();
    return rejected('inventory_full');
  }
  tally.cashSpent += price;
  tally.itemsBought[item]++;
  return OK;
}
