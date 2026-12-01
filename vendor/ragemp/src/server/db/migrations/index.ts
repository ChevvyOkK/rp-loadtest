import type { Migration } from 'kysely';
import { accountsMigration } from './2026-11-21-01-accounts';
import { charactersMigration } from './2026-11-21-02-characters';
import { inventoryMigration } from './2026-11-22-01-inventory';
import { adminMigration } from './2026-11-23-01-admin';
import { moneyLedgerMigration } from './2026-11-30-01-money-ledger';
import { anticheatMigration } from './2026-11-30-02-anticheat';
import { jailMigration } from './2026-11-30-03-jail';
import { discordLinkMigration } from './2026-12-01-01-discord-link';

// Explicit registry instead of Kysely's FileMigrationProvider: no dynamic import() of file paths,
// so it behaves the same under tsx, in a bundle and with Windows paths.
// Kysely applies migrations in key order, so keys are prefixed with a sortable date.
export const migrations: Record<string, Migration> = {
  '2026-11-21-01-accounts': accountsMigration,
  '2026-11-21-02-characters': charactersMigration,
  '2026-11-22-01-inventory': inventoryMigration,
  '2026-11-23-01-admin': adminMigration,
  '2026-11-30-01-money-ledger': moneyLedgerMigration,
  '2026-11-30-02-anticheat': anticheatMigration,
  '2026-11-30-03-jail': jailMigration,
  '2026-12-01-01-discord-link': discordLinkMigration,
};
