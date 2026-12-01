import bcrypt from 'bcryptjs';
import type { Db } from '../vendor/ragemp/src/server/core/db';
import {
  STARTING_BANK,
  STARTING_CASH,
} from '../vendor/ragemp/src/server/modules/character/character.service';
import { STARTING_KIT } from '../vendor/ragemp/src/server/modules/inventory/inventory.service';

export const PLAYER_PASSWORD = 'loadtest-password';
const CHUNK = 500;

export interface SeededPlayer {
  accountId: number;
  characterId: number;
  login: string;
  firstName: string;
  lastName: string;
}

// Character names allow letters only (NAME_PATTERN): the number in base 26 written with letters.
function letters(n: number): string {
  let result = '';
  for (let rest = n + 1; rest > 0; rest = Math.floor(rest / 26)) {
    result = String.fromCharCode(97 + (rest % 26)) + result;
  }
  return result;
}

/**
 * Creates `count` accounts, each with a character, the starting kit and the `starting` ledger rows, the
 * way the game does for a new player. Written with bulk inserts: seeding 1000 players through the
 * services would take longer than a short run.
 */
export async function seedPlayers(db: Db, count: number, bcryptRounds: number): Promise<SeededPlayer[]> {
  // One hash for everyone: the login cost under test is the bcrypt compare, not creating the hash.
  const passwordHash = bcrypt.hashSync(PLAYER_PASSWORD, bcryptRounds);
  const players = Array.from({ length: count }, (_, i) => ({
    login: `lt_${i}`,
    firstName: 'Load',
    lastName: `Player${letters(i)}`,
  }));

  for (const chunk of chunked(players)) {
    await db
      .insertInto('accounts')
      .values(chunk.map((p) => ({ login: p.login, password_hash: passwordHash })))
      .execute();
  }

  // Ids are read back instead of derived from insertId: nothing here may assume they are consecutive.
  const accounts = await db.selectFrom('accounts').select(['id', 'login']).execute();
  const accountIds = new Map(accounts.map((row) => [row.login, row.id]));

  for (const chunk of chunked(players)) {
    await db
      .insertInto('characters')
      .values(
        chunk.map((p) => ({
          account_id: accountIds.get(p.login)!,
          first_name: p.firstName,
          last_name: p.lastName,
          gender: 'male' as const,
          father: 0,
          mother: 21,
          similarity: 50,
          skin_tone: 50,
          hair: 0,
          hair_color: 0,
          eye_color: 0,
          pos_x: 0,
          pos_y: 0,
          pos_z: 0,
          heading: 0,
          health: 100,
          cash: STARTING_CASH,
          bank: STARTING_BANK,
        })),
      )
      .execute();
  }

  const characters = await db.selectFrom('characters').select(['id', 'account_id']).execute();
  const characterIds = new Map(characters.map((row) => [row.account_id, row.id]));
  const seeded = players.map((p): SeededPlayer => {
    const accountId = accountIds.get(p.login)!;
    return { ...p, accountId, characterId: characterIds.get(accountId)! };
  });

  for (const chunk of chunked(seeded)) {
    await db
      .insertInto('money_transactions')
      .values(
        chunk.flatMap((p) => [
          {
            character_id: p.characterId,
            kind: 'cash' as const,
            amount: STARTING_CASH,
            balance_after: STARTING_CASH,
            reason: 'starting',
          },
          {
            character_id: p.characterId,
            kind: 'bank' as const,
            amount: STARTING_BANK,
            balance_after: STARTING_BANK,
            reason: 'starting',
          },
        ]),
      )
      .execute();
    await db
      .insertInto('inventory_items')
      .values(
        chunk.flatMap((p) =>
          STARTING_KIT.map((stack, slot) => ({
            character_id: p.characterId,
            slot,
            item_key: stack.itemKey,
            quantity: stack.quantity,
          })),
        ),
      )
      .execute();
  }
  return seeded;
}

function chunked<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) result.push(items.slice(i, i + CHUNK));
  return result;
}
