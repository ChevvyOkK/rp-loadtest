import type { Selectable } from 'kysely';
import { isDuplicateKeyError, type Db } from '../../core/db';
import type { MoneyReason } from '../../../shared/bank';
import type { MoneyKind } from '../../../shared/character';
import type { CharactersTable } from '../../db/schema';
import type { Balance, Character, CharacterState, CharacterStore, NewCharacter } from './character.service';
import { applyMoneyChanges } from './money';

export class CharacterRepository implements CharacterStore {
  constructor(private readonly db: Db) {}

  async findByAccount(accountId: number): Promise<Character | undefined> {
    const row = await this.db
      .selectFrom('characters')
      .selectAll()
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return row && toCharacter(row);
  }

  // Both uniqueness rules (one character per account, unique full name) are enforced by indexes,
  // so concurrent creations can't slip past a "SELECT first" check.
  async create(character: NewCharacter): Promise<Character | 'name_taken' | 'already_has_character'> {
    const { appearance: a, position: p } = character;
    try {
      const id = await this.db.transaction().execute(async (trx) => {
        const result = await trx
          .insertInto('characters')
          .values({
            account_id: character.accountId,
            first_name: character.firstName,
            last_name: character.lastName,
            gender: character.gender,
            father: a.father,
            mother: a.mother,
            similarity: a.similarity,
            skin_tone: a.skinTone,
            hair: a.hair,
            hair_color: a.hairColor,
            eye_color: a.eyeColor,
            pos_x: p.x,
            pos_y: p.y,
            pos_z: p.z,
            heading: p.heading,
            health: character.health,
            cash: character.cash,
            bank: character.bank,
          })
          .executeTakeFirstOrThrow();
        const characterId = Number(result.insertId);

        // Starting money enters the economy here, so it is recorded like any other income.
        const starting = (['cash', 'bank'] as const).filter((kind) => character[kind] > 0);
        if (starting.length > 0) {
          await trx
            .insertInto('money_transactions')
            .values(
              starting.map((kind) => ({
                character_id: characterId,
                kind,
                amount: character[kind],
                balance_after: character[kind],
                reason: 'starting',
              })),
            )
            .execute();
        }
        return characterId;
      });
      return { ...character, id };
    } catch (err) {
      if (isDuplicateKeyError(err, 'characters_name_unique')) return 'name_taken';
      if (isDuplicateKeyError(err, 'account_id')) return 'already_has_character';
      throw err;
    }
  }

  async addMoney(
    characterId: number,
    kind: MoneyKind,
    amount: number,
    reason: MoneyReason,
  ): Promise<Balance> {
    const balances = await applyMoneyChanges(this.db, [{ characterId, kind, amount, reason }]);
    // A credit can't be refused for lack of funds, so null here would be a bug.
    const balance = balances?.get(characterId);
    if (!balance) throw new Error(`Credit to character ${characterId} was not applied`);
    return balance;
  }

  async saveState(characterId: number, { position, health }: CharacterState): Promise<void> {
    await this.db
      .updateTable('characters')
      .set({
        pos_x: position.x,
        pos_y: position.y,
        pos_z: position.z,
        heading: position.heading,
        health,
      })
      .where('id', '=', characterId)
      .execute();
  }
}

function toCharacter(row: Selectable<CharactersTable>): Character {
  return {
    id: row.id,
    accountId: row.account_id,
    firstName: row.first_name,
    lastName: row.last_name,
    gender: row.gender,
    appearance: {
      father: row.father,
      mother: row.mother,
      similarity: row.similarity,
      skinTone: row.skin_tone,
      hair: row.hair,
      hairColor: row.hair_color,
      eyeColor: row.eye_color,
    },
    position: { x: row.pos_x, y: row.pos_y, z: row.pos_z, heading: row.heading },
    health: row.health,
    cash: row.cash,
    bank: row.bank,
  };
}
