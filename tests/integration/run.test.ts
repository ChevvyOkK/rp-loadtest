import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { collectFacts, evaluateInvariants } from '../../src/invariants';
import { executeRun } from '../../src/run';
import { parseScenario } from '../../src/scenario';
import { connectStand, standConfigFromEnv } from '../../src/stand';

// Needs the stand from .env.example or the CI service containers.
const stand = standConfigFromEnv(process.env, 10);

const scenario = parseScenario(`
name: integration
players: 8
rampUpSec: 1
durationSec: 3
thinkTimeMs: [20, 60]
bcryptRounds: 4
actions:
  - { action: transfer, weight: 30, amount: [1, 300] }
  - { action: deposit, weight: 10 }
  - { action: withdraw, weight: 10 }
  - { action: shop_buy, weight: 15, item: water }
  - { action: inventory_move, weight: 10 }
  - { action: inventory_give, weight: 10 }
  - { action: history, weight: 5 }
  - { action: report, weight: 5 }
  - { action: relogin, weight: 5 }
`);

describe('against the real stand', () => {
  it('runs every action without errors and keeps every invariant', async () => {
    const result = await executeRun(scenario, stand, {}, 1);

    expect(result.snapshot.total.errors, JSON.stringify(result.snapshot.errorMessages)).toBe(0);
    expect(result.snapshot.ops.map((o) => o.name).sort()).toEqual(
      [
        'deposit',
        'history',
        'inventory_give',
        'inventory_move',
        'login',
        'relogin',
        'report',
        'shop_buy',
        'transfer',
        'withdraw',
      ].sort(),
    );
    expect(result.invariants.filter((c) => !c.ok)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it('the invariant check notices money that appeared from nowhere', async () => {
    const result = await executeRun(scenario, stand, { players: 4, durationSec: 1, rampUpSec: 0 }, 2);
    expect(result.passed).toBe(true);

    const connected = await connectStand(stand);
    try {
      // What a broken balance update would do: change the balance without a ledger row.
      await sql`UPDATE characters SET bank = bank + 1 ORDER BY id LIMIT 1`.execute(connected.db);
      const facts = await collectFacts(connected.db, 4);
      const failed = evaluateInvariants(facts, {
        cashSpent: -(facts.ledgerByReason.shop_purchase ?? 0) - (facts.ledgerByReason.shop_refund ?? 0),
        itemsBought: { water: facts.itemsInDb.water - 12, burger: 0, medkit: 0, phone: 0 },
      })
        .filter((c) => !c.ok)
        .map((c) => c.name);
      expect(failed).toEqual(expect.arrayContaining(['money_conserved', 'balances_match_ledger']));
    } finally {
      await connected.close();
    }
  });
});
