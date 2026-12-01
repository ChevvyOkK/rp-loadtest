import type { BankErrorCode, LedgerEntry } from '../../../shared/bank';
import { NAME_PATTERN } from '../../../shared/character';
import {
  isValidPayment,
  type Balance,
  type BalanceCache,
  type MoneyChange,
} from '../character/character.service';

// Implemented by BankRepository.
export interface BankStore {
  /** All changes or none; null when a debit isn't covered. */
  applyMoneyChanges(changes: MoneyChange[]): Promise<Map<number, Balance> | null>;
  findCharacterIdByName(firstName: string, lastName: string): Promise<number | undefined>;
  history(characterId: number, limit: number): Promise<LedgerEntry[]>;
}

export const HISTORY_LIMIT = 20;

type Fail = { ok: false; error: BankErrorCode };
export type BankResult = { ok: true; balance: Balance } | Fail;
export type TransferResult =
  { ok: true; balance: Balance; recipientId: number; recipientBalance: Balance } | Fail;

const fail = (error: BankErrorCode): Fail => ({ ok: false, error });

// Decides which balances change and by how much; applying them atomically is the store's job.
export class BankService {
  constructor(
    private readonly store: BankStore,
    private readonly balances: BalanceCache,
  ) {}

  deposit(characterId: number, amount: number): Promise<BankResult> {
    return this.moveOwnMoney(characterId, amount, 'cash', 'bank');
  }

  withdraw(characterId: number, amount: number): Promise<BankResult> {
    return this.moveOwnMoney(characterId, amount, 'bank', 'cash');
  }

  // By the recipient's character name, so money can be sent to someone who is offline.
  async transfer(
    fromId: number,
    firstName: string,
    lastName: string,
    amount: number,
  ): Promise<TransferResult> {
    if (!isValidPayment(amount)) return fail('invalid_amount');
    if (!NAME_PATTERN.test(firstName) || !NAME_PATTERN.test(lastName)) return fail('recipient_not_found');

    const toId = await this.store.findCharacterIdByName(firstName, lastName);
    if (toId === undefined) return fail('recipient_not_found');
    if (toId === fromId) return fail('self_transfer');

    const result = await this.apply([
      { characterId: fromId, kind: 'bank', amount: -amount, reason: 'transfer_out', counterpartyId: toId },
      { characterId: toId, kind: 'bank', amount, reason: 'transfer_in', counterpartyId: fromId },
    ]);
    if (!result) return fail('insufficient_funds');
    return { ok: true, balance: result.get(fromId)!, recipientId: toId, recipientBalance: result.get(toId)! };
  }

  history(characterId: number): Promise<LedgerEntry[]> {
    return this.store.history(characterId, HISTORY_LIMIT);
  }

  private async moveOwnMoney(
    characterId: number,
    amount: number,
    from: 'cash' | 'bank',
    to: 'cash' | 'bank',
  ): Promise<BankResult> {
    if (!isValidPayment(amount)) return fail('invalid_amount');
    const reason = to === 'bank' ? 'bank_deposit' : 'bank_withdraw';

    const result = await this.apply([
      { characterId, kind: from, amount: -amount, reason },
      { characterId, kind: to, amount, reason },
    ]);
    if (!result) return fail('insufficient_funds');
    return { ok: true, balance: result.get(characterId)! };
  }

  private async apply(changes: MoneyChange[]): Promise<Map<number, Balance> | null> {
    const result = await this.store.applyMoneyChanges(changes);
    if (result) for (const [characterId, balance] of result) this.balances.applyBalance(characterId, balance);
    return result;
  }
}
