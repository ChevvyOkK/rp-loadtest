// Copies the backend layers of ragemp-rp-server into vendor/ragemp, keeping the same relative layout
// (src/server, src/shared), so the harness imports exactly the code the game server runs.
// The source repository is private, so CI cannot check it out: the copy is committed instead.
// Usage: npm run sync-vendor -- [path to ragemp-rp-server, default ../../RageMP]
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const source = resolve(process.argv[2] ?? '../../RageMP');
const target = resolve('vendor/ragemp');

const files = [
  'src/server/core/config.ts',
  'src/server/core/db.ts',
  'src/server/core/logger.ts',
  'src/server/core/redis.ts',
  'src/server/core/validation.ts',
  'src/server/db/schema.ts',
  'src/server/db/migrator.ts',
  'src/server/modules/auth/auth.attempts.ts',
  'src/server/modules/auth/auth.password.ts',
  'src/server/modules/auth/auth.repository.ts',
  'src/server/modules/auth/auth.service.ts',
  'src/server/modules/bank/bank.repository.ts',
  'src/server/modules/bank/bank.service.ts',
  'src/server/modules/bridge/bridge.connection.ts',
  'src/server/modules/bridge/bridge.messages.ts',
  'src/server/modules/character/character.repository.ts',
  'src/server/modules/character/character.service.ts',
  'src/server/modules/character/money.ts',
  'src/server/modules/inventory/inventory.repository.ts',
  'src/server/modules/inventory/inventory.service.ts',
  'src/shared/auth.ts',
  'src/shared/bank.ts',
  'src/shared/character.ts',
  'src/shared/items.ts',
  'src/shared/jobs.ts',
];

rmSync(target, { recursive: true, force: true });
for (const file of files) {
  mkdirSync(dirname(join(target, file)), { recursive: true });
  cpSync(join(source, file), join(target, file));
}

// Migrations are copied whole: the registry (index.ts) must list every file next to it.
const migrations = 'src/server/db/migrations';
mkdirSync(join(target, migrations), { recursive: true });
for (const name of readdirSync(join(source, migrations))) {
  cpSync(join(source, migrations, name), join(target, migrations, name));
}

const commit = execSync('git rev-parse HEAD', { cwd: source }).toString().trim();
writeFileSync(join(target, 'SOURCE.txt'), `ragemp-rp-server @ ${commit}\n`);
console.log(`Vendored ${files.length} files + migrations from ${source} @ ${commit}`);
