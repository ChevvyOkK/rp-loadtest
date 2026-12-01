import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { renderConsole } from './report/console';
import { renderHtml } from './report/html';
import { executeRun } from './run';
import { loadScenario } from './scenario';
import { GAME_DB_POOL_SIZE, standConfigFromEnv } from './stand';

const USAGE = `Usage: rp-loadtest run <scenario.yaml> [options]

Options:
  --players <n>     override the number of virtual players
  --ramp-up <sec>   override the ramp-up time
  --duration <sec>  override the steady-state time
  --bcrypt-rounds <n>  override the bcrypt cost (the game uses 10)
  --hasher <kind>   inline (the game's own, main thread) or worker (worker threads), default inline
  --db-pool <n>     MariaDB connection pool size (default ${GAME_DB_POOL_SIZE}, what the game server uses)
  --seed <n>        seed of the random action choice (default 1)
  --out <dir>       where report.html and results.json go (default out)

Stand connection comes from DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, REDIS_URL, AMQP_URL
(a .env file in the current directory is read if present). DB_NAME must end with _loadtest or _test.`;

function numberOption(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`--${name} must be a non-negative number`);
  return parsed;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      players: { type: 'string' },
      'ramp-up': { type: 'string' },
      duration: { type: 'string' },
      'db-pool': { type: 'string' },
      'bcrypt-rounds': { type: 'string' },
      hasher: { type: 'string', default: 'inline' },
      seed: { type: 'string' },
      out: { type: 'string', default: 'out' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, scenarioPath] = positionals;
  if (values.help || command !== 'run' || !scenarioPath) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }

  if (values.hasher !== 'inline' && values.hasher !== 'worker') {
    throw new Error('--hasher must be inline or worker');
  }
  if (existsSync('.env')) process.loadEnvFile('.env');
  const stand = standConfigFromEnv(
    process.env,
    numberOption(values['db-pool'], 'db-pool') ?? GAME_DB_POOL_SIZE,
  );
  const scenario = loadScenario(scenarioPath);

  const result = await executeRun(
    scenario,
    stand,
    {
      players: numberOption(values.players, 'players'),
      rampUpSec: numberOption(values['ramp-up'], 'ramp-up'),
      durationSec: numberOption(values.duration, 'duration'),
      bcryptRounds: numberOption(values['bcrypt-rounds'], 'bcrypt-rounds'),
      hasher: values.hasher,
    },
    numberOption(values.seed, 'seed') ?? 1,
    (line) => console.error(line),
  );

  console.log(`\n${renderConsole(result)}`);
  const out = values.out;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'report.html'), renderHtml(result));
  writeFileSync(join(out, 'results.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`\nReport: ${join(out, 'report.html')}`);
  return result.passed ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
  },
);
