import { describe, expect, it } from 'vitest';
import { evaluateInvariants, type Facts } from '../../src/invariants';
import type { Tally } from '../../src/world';

// Two players with the starting kit (phone 1, water 3, burger 2, medkit 1) and 5500 each.
const healthy: Facts = {
  players: 2,
  balanceTotal: 11000 - 20,
  startingTotal: 11000,
  balancesOffLedger: 0,
  lastRowMismatches: 0,
  ledgerByReason: {
    starting: 11000,
    transfer_in: 70,
    transfer_out: -70,
    bank_deposit: 0,
    bank_withdraw: 0,
    shop_purchase: -20,
  },
  itemsInDb: { water: 7, burger: 4, medkit: 2, phone: 2 },
  badStacks: 0,
};
const tally: Tally = { cashSpent: 20, itemsBought: { water: 1, burger: 0, medkit: 0, phone: 0 } };

const failed = (facts: Facts, t = tally) =>
  evaluateInvariants(facts, t)
    .filter((c) => !c.ok)
    .map((c) => c.name);

describe('evaluateInvariants', () => {
  it('passes a consistent database', () => {
    expect(failed(healthy)).toEqual([]);
  });

  it('catches minted money', () => {
    expect(failed({ ...healthy, balanceTotal: healthy.balanceTotal + 1 })).toEqual(['money_conserved']);
  });

  it('catches a one-sided transfer', () => {
    const ledgerByReason = { ...healthy.ledgerByReason, transfer_in: 80 };
    expect(failed({ ...healthy, ledgerByReason })).toEqual(['transfers_net_zero']);
  });

  it('catches a purchase the clients never saw complete', () => {
    expect(failed(healthy, { ...tally, cashSpent: 0 })).toContain('shop_ledger_matches_clients');
  });

  it('catches a duplicated or lost item', () => {
    expect(failed({ ...healthy, itemsInDb: { ...healthy.itemsInDb, burger: 5 } })).toEqual([
      'items_conserved_burger',
    ]);
  });

  it('reports ledger and stack problems', () => {
    expect(failed({ ...healthy, balancesOffLedger: 2, lastRowMismatches: 1, badStacks: 3 })).toEqual([
      'balances_match_ledger',
      'ledger_tail_matches_balance',
      'stack_limits',
    ]);
  });
});
