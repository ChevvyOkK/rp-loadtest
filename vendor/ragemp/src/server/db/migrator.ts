import { Migrator } from 'kysely';
import type { Db } from '../core/db';
import { migrations } from './migrations';

// Shared by the `npm run migrate` CLI and the integration test setup.
export function createMigrator(db: Db): Migrator {
  return new Migrator({ db, provider: { getMigrations: async () => migrations } });
}
