import { sql } from 'kysely';
import { ITEMS, ITEM_KEYS, type ItemKey } from '../vendor/ragemp/src/shared/items';
import type { Db } from '../vendor/ragemp/src/server/core/db';
import { STARTING_KIT } from '../vendor/ragemp/src/server/modules/inventory/inventory.service';
import type { Tally } from './world';

/** Numbers read from the database after the run. */
export interface Facts {
  players: number;
  /** Sum of cash and bank over all characters right now. */
  balanceTotal: number;
  /** Sum of the ledger rows with reason `starting`: the only way money enters the economy. */
  startingTotal: number;
  /** Characters whose cash or bank differs from the sum of their ledger rows. */
  balancesOffLedger: number;
  /** Characters whose newest ledger row says a different balance than the character row. */
  lastRowMismatches: number;
  ledgerByReason: Record<string, number>;
  itemsInDb: Record<ItemKey, number>;
  /** Inventory rows with a quantity outside 1..maxStack. */
  badStacks: number;
}

export interface Check {
  name: string;
  description: string;
  ok: boolean;
  expected: number;
  actual: number;
}

export async function collectFacts(db: Db, players: number): Promise<Facts> {
  const num = (value: unknown): number => Number(value ?? 0);

  const totals = await sql<{ total: string | null }>`
    SELECT SUM(cash) + SUM(bank) AS total FROM characters`.execute(db);

  const reasons = await sql<{ reason: string; total: string }>`
    SELECT reason, SUM(amount) AS total FROM money_transactions GROUP BY reason`.execute(db);
  const ledgerByReason = Object.fromEntries(reasons.rows.map((row) => [row.reason, num(row.total)]));

  const offLedger = await sql<{ n: string }>`
    SELECT COUNT(*) AS n FROM characters c
    LEFT JOIN (
      SELECT character_id,
             SUM(CASE WHEN kind = 'cash' THEN amount ELSE 0 END) AS cash,
             SUM(CASE WHEN kind = 'bank' THEN amount ELSE 0 END) AS bank
      FROM money_transactions GROUP BY character_id
    ) l ON l.character_id = c.id
    WHERE c.cash <> COALESCE(l.cash, 0) OR c.bank <> COALESCE(l.bank, 0)`.execute(db);

  // Ids grow in the order changes were applied: the character row stays locked from the update to the
  // ledger insert, so the highest id per character and kind is its latest change.
  const lastRows = await sql<{ n: string }>`
    SELECT COUNT(*) AS n FROM characters c
    JOIN (SELECT character_id, kind, MAX(id) AS last_id FROM money_transactions GROUP BY character_id, kind) m
      ON m.character_id = c.id
    JOIN money_transactions t ON t.id = m.last_id
    WHERE (m.kind = 'cash' AND t.balance_after <> c.cash) OR (m.kind = 'bank' AND t.balance_after <> c.bank)
  `.execute(db);

  const items = await db
    .selectFrom('inventory_items')
    .select(['item_key', sql<string>`SUM(quantity)`.as('total')])
    .groupBy('item_key')
    .execute();
  const itemsInDb = Object.fromEntries(ITEM_KEYS.map((key) => [key, 0])) as Record<ItemKey, number>;
  for (const row of items) itemsInDb[row.item_key as ItemKey] = num(row.total);

  const stackLimits = ITEM_KEYS.map((key) => sql`(item_key = ${key} AND quantity > ${ITEMS[key].maxStack})`);
  const badStacks = await sql<{ n: string }>`
    SELECT COUNT(*) AS n FROM inventory_items WHERE quantity <= 0 OR ${sql.join(stackLimits, sql` OR `)}`.execute(
    db,
  );

  return {
    players,
    balanceTotal: num(totals.rows[0]?.total),
    startingTotal: ledgerByReason.starting ?? 0,
    balancesOffLedger: num(offLedger.rows[0]?.n),
    lastRowMismatches: num(lastRows.rows[0]?.n),
    ledgerByReason,
    itemsInDb,
    badStacks: num(badStacks.rows[0]?.n),
  };
}

/** Pure: compares what the database holds with what the virtual players say they did. */
export function evaluateInvariants(facts: Facts, tally: Tally): Check[] {
  const reason = (name: string): number => facts.ledgerByReason[name] ?? 0;
  const checks: Check[] = [];
  const add = (name: string, description: string, expected: number, actual: number): void => {
    checks.push({ name, description, ok: expected === actual, expected, actual });
  };

  add(
    'money_conserved',
    'Total cash and bank equals the starting money minus what the players paid in the shop',
    facts.startingTotal - tally.cashSpent,
    facts.balanceTotal,
  );
  add(
    'balances_match_ledger',
    'Characters whose balance differs from the sum of their ledger rows',
    0,
    facts.balancesOffLedger,
  );
  add(
    'ledger_tail_matches_balance',
    'Characters whose newest ledger row shows a different balance',
    0,
    facts.lastRowMismatches,
  );
  add(
    'transfers_net_zero',
    'Transfers neither create nor destroy money (transfer_in + transfer_out)',
    0,
    reason('transfer_in') + reason('transfer_out'),
  );
  add(
    'bank_moves_net_zero',
    'Deposits and withdrawals only move money between cash and bank',
    0,
    reason('bank_deposit') + reason('bank_withdraw'),
  );
  add(
    'shop_ledger_matches_clients',
    'Shop rows in the ledger equal what the players counted as spent',
    -tally.cashSpent,
    reason('shop_purchase') + reason('shop_refund'),
  );
  for (const key of ITEM_KEYS) {
    const kit = STARTING_KIT.find((stack) => stack.itemKey === key)?.quantity ?? 0;
    add(
      `items_conserved_${key}`,
      `Total ${key} equals the starting kits plus what the players bought`,
      kit * facts.players + tally.itemsBought[key],
      facts.itemsInDb[key],
    );
  }
  add('stack_limits', 'Inventory rows outside 1..maxStack', 0, facts.badStacks);
  return checks;
}
