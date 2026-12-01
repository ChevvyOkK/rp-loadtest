import type { MoneyKind } from './character';
import type { Point } from './jobs';

// Why a balance changed. Stored with every ledger row, so any amount can be traced to its source.
export type MoneyReason =
  | 'starting'
  | 'job_courier'
  | 'admin_give'
  | 'bank_deposit'
  | 'bank_withdraw'
  | 'transfer_out'
  | 'transfer_in';

export interface LedgerEntry {
  id: number;
  kind: MoneyKind;
  /** Signed: negative for money leaving the balance. */
  amount: number;
  balanceAfter: number;
  reason: MoneyReason;
  counterpartyName: string | null;
  /** ISO date. */
  createdAt: string;
}

/** Server -> UI payload. */
export interface BankView {
  cash: number;
  bank: number;
  history: LedgerEntry[];
}

export const ATMS: Point[] = [
  { x: -1040.0, y: -2745.0, z: 20.2 }, // airport, next to the spawn point
  { x: 147.0, y: -1035.0, z: 29.3 }, // Legion Square
];
export const ATM_RADIUS = 3;

export type BankErrorCode =
  'not_at_atm' | 'invalid_amount' | 'insufficient_funds' | 'recipient_not_found' | 'self_transfer';
