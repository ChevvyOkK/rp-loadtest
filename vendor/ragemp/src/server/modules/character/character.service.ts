import type { MoneyReason } from '../../../shared/bank';
import {
  NAME_PATTERN,
  type CharacterDraft,
  type CharacterErrorCode,
  type MoneyKind,
} from '../../../shared/character';

export interface Position {
  x: number;
  y: number;
  z: number;
  heading: number;
}

// What the periodic save writes. Money is not part of it: every money change is written to the
// database at the moment it happens, atomically. Saving a cached balance from memory every few minutes
// would overwrite those changes with stale values (lost update).
export interface CharacterState {
  position: Position;
  health: number;
}

export interface Character extends CharacterDraft, CharacterState {
  id: number;
  accountId: number;
  cash: number;
  bank: number;
}

export type NewCharacter = Omit<Character, 'id'>;

// Implemented by CharacterRepository; tests pass an in-memory version.
export interface CharacterStore {
  findByAccount(accountId: number): Promise<Character | undefined>;
  create(character: NewCharacter): Promise<Character | 'name_taken' | 'already_has_character'>;
  saveState(characterId: number, state: CharacterState): Promise<void>;
  /** Adds `amount` atomically in the database and returns the balances after the change. */
  addMoney(characterId: number, kind: MoneyKind, amount: number, reason: MoneyReason): Promise<Balance>;
}

export interface Balance {
  cash: number;
  bank: number;
}

export interface MoneyChange {
  characterId: number;
  kind: MoneyKind;
  /** Signed: positive credits, negative debits. Never 0. */
  amount: number;
  reason: MoneyReason;
  counterpartyId?: number | null;
}

// Implemented by CharacterService: modules that change money elsewhere refresh the HUD cache through it.
export interface BalanceCache {
  applyBalance(characterId: number, balance: Balance): void;
}

export type CreateResult = { ok: true; character: Character } | { ok: false; error: CharacterErrorCode };

export const STARTING_CASH = 500;
export const STARTING_BANK = 5000;
export const FULL_HEALTH = 100;
// Upper bound for one payment: a bug that computes an absurd amount fails instead of minting money.
export const MAX_SINGLE_PAYMENT = 1000000;
export function isValidPayment(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_SINGLE_PAYMENT;
}

export const DEFAULT_SPAWN: Position = { x: -1037.7, y: -2738.0, z: 20.2, heading: 330 };

export class CharacterService {
  // Keyed by player id: the characters currently in the game on this server.
  private readonly online = new Map<number, Character>();
  private readonly pending = new Set<number>();

  constructor(private readonly store: CharacterStore) {}

  get(playerId: number): Character | undefined {
    return this.online.get(playerId);
  }

  async load(playerId: number, accountId: number): Promise<Character | undefined> {
    const character = await this.store.findByAccount(accountId);
    if (!character) return undefined;

    // Whoever logged out dead comes back alive instead of dying again on spawn.
    if (character.health <= 0) character.health = FULL_HEALTH;
    this.online.set(playerId, character);
    return character;
  }

  async create(playerId: number, accountId: number, draft: CharacterDraft): Promise<CreateResult> {
    if (this.online.has(playerId)) return { ok: false, error: 'already_has_character' };
    if (this.pending.has(playerId)) return { ok: false, error: 'busy' };
    if (!NAME_PATTERN.test(draft.firstName) || !NAME_PATTERN.test(draft.lastName)) {
      return { ok: false, error: 'invalid_name' };
    }

    this.pending.add(playerId);
    try {
      // Starting money and position are decided here, never taken from the client.
      const created = await this.store.create({
        ...draft,
        accountId,
        position: DEFAULT_SPAWN,
        health: FULL_HEALTH,
        cash: STARTING_CASH,
        bank: STARTING_BANK,
      });
      if (typeof created === 'string') return { ok: false, error: created };

      this.online.set(playerId, created);
      return { ok: true, character: created };
    } finally {
      this.pending.delete(playerId);
    }
  }

  async save(playerId: number, state: CharacterState): Promise<void> {
    const character = this.online.get(playerId);
    if (!character) return;
    Object.assign(character, state);
    await this.store.saveState(character.id, state);
  }

  // The map entry is removed before the first await, so a new player who gets the same id
  // while the write is in flight never sees the old character.
  async saveAndUnload(playerId: number, state: CharacterState): Promise<void> {
    const character = this.online.get(playerId);
    if (!character) return;
    this.online.delete(playerId);
    await this.store.saveState(character.id, state);
  }

  // Works for offline characters too. The online cache is refreshed only for display (HUD):
  // the database stays the single source of truth for money.
  async addMoney(
    characterId: number,
    kind: MoneyKind,
    amount: number,
    reason: MoneyReason,
  ): Promise<Balance> {
    if (!isValidPayment(amount)) throw new Error(`Invalid payment amount: ${amount}`);
    const balance = await this.store.addMoney(characterId, kind, amount, reason);
    this.applyBalance(characterId, balance);
    return balance;
  }

  /** Refreshes the cached balance of an online character after a change made elsewhere. */
  applyBalance(characterId: number, balance: Balance): void {
    for (const character of this.online.values()) {
      if (character.id === characterId) Object.assign(character, balance);
    }
  }

  unload(playerId: number): void {
    this.online.delete(playerId);
  }
}
