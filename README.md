English · [Русский](README.ru.md)

# rp-loadtest

A load-test harness for the backend of a GTA RP server. A TypeScript CLI starts N virtual players from a YAML scenario against the **real** server code ([ragemp-rp-server](https://github.com/ChevvyOkK/ragemp-rp-server): services and repositories without the `mp` global) on MariaDB, Redis and RabbitMQ. It measures p50/p95/p99, errors and throughput, writes a report to the console and to HTML, and after the run checks the **money invariant** in the database.

The point of the project is to show not "I wrote a server" but "I measured it, found the bottleneck and checked the fix with numbers".

## What the run found (short)

With 50 players and the server's own settings, **the p95 of gameplay operations is 190 ms with a median of 3 ms**. The cause is not the database: bcrypt (pure JS, `bcryptjs`) is computed on the main thread and blocks the event loop that serves all the other players. If bcrypt is moved to worker threads, p95 drops to 4.8 ms with the same load and the same operations. Details and the table are below.

## How it is built

```
 scenarios/*.yaml ──> runner (N players, ramp-up, think time, seed)
                          │
                          ▼
   world.ts: AuthService, CharacterService, BankService, InventoryService  ← vendor/ragemp (copy of the server code)
                          │                    │             │
                       MariaDB              Redis        RabbitMQ
                          │
                          ▼
   metrics (HdrHistogram) ─> console + report.html + results.json
   invariants (SQL on the final database) ─> exit code 0 / 1
```

- **What is called.** The same classes as in the game: `AuthService` + `RedisLoginAttempts` + bcrypt, `CharacterService`, `BankService`, `InventoryService`, `applyMoneyChanges` with row locks, publishing to RabbitMQ with confirms (`bridge.messages`). One instance of each service for all players, as in the single process of the game server.
- **What is missing.** The event layer (`*.events.ts`): it is tied to `mp`. So the rate limit on remote events, distance checks and the RAGE MP network code itself are not tested. The load goes straight into the services, so this is a load on the backend, not on the whole game server.
- **The server repository is private**, and CI cannot clone it. So the needed files are kept as a copy in [`vendor/ragemp`](vendor/ragemp) (25 files + migrations, the source commit is in `vendor/ragemp/SOURCE.txt`). To update the copy from the neighboring repository: `npm run sync-vendor -- ../../RageMP` (the default path is exactly that). The copy is not edited by hand, not linted and not formatted.
- **There is no shop in the game yet.** The `shop_buy` scenario is built from the same primitives (a charge through `applyMoneyChanges`, an item through `InventoryRepository`) with local reasons `shop_purchase`/`shop_refund`; prices are in `src/world.ts`.

## Running

You need Node 20+ and a test stand. Docker is not required locally: your own MariaDB 11, Redis 7 and RabbitMQ 4 will do. `docker compose up -d` starts all three with the same images and passwords as in CI (the author's machine has no Docker, so the compose file was not run locally; CI uses the same images as service containers).

```bash
cp .env.example .env     # the database must be named *_loadtest or *_test
npm ci
npm start -- run scenarios/smoke.yaml
npm start -- run scenarios/economy.yaml --players 500 --duration 30 --db-pool 40
```

Before a run, all game tables are cleared, so the database name must end in `_loadtest` or `_test`, otherwise the program refuses to start. Options:

| option                                 | what it does                                                    |
| -------------------------------------- | --------------------------------------------------------------- |
| `--players`, `--ramp-up`, `--duration` | override the values from the scenario                           |
| `--db-pool`                            | MariaDB pool size (hard-coded to 10 in the game)                |
| `--bcrypt-rounds`                      | bcrypt cost (10 in the game)                                    |
| `--hasher worker`                      | bcrypt in two worker threads instead of the main thread         |
| `--seed`                               | seed for action choice: the same seed repeats the same sequence |
| `--out`                                | where to write `report.html` and `results.json`                 |

Exit code: `0` the run is clean, `1` an invariant is violated or a threshold from the scenario is exceeded, `2` startup error.

## Scenarios

```yaml
name: smoke
players: 50
rampUpSec: 5 # players join evenly over this time
durationSec: 20 # after ramp-up everyone plays this long
thinkTimeMs: [100, 400]
bcryptRounds: 10
thresholds: # optional; a violation gives exit code 1
  maxErrorRate: 0.01
  maxP95Ms: 500 # for gameplay operations, without login
actions: # after login a player picks an action by weight
  - { action: transfer, weight: 25, amount: [1, 200] }
  - { action: shop_buy, weight: 15, item: water }
```

Actions: `transfer`, `deposit`, `withdraw`, `shop_buy`, `inventory_move`, `inventory_give`, `history`, `report` (publish to RabbitMQ), `relogin` (save the character, log out, log in again). Login (`login`) runs once when a player starts and is measured separately. Scenario validation gives clear errors with the path to the field.

## Measurement method

- **Closed model.** A player waits for the answer, thinks, and sends the next request. Under overload the request flow lowers itself instead of piling up, so the percentiles here are **understated** compared with a fixed-rate model (the coordinated omission problem). This is acceptable for estimating "how much the server can take", but not for an SLA.
- **Histogram.** HdrHistogram, microseconds, 3 significant digits. Kept per operation, for the whole run and for each second (the chart).
- **`rejected` and `errors`.** A refusal by a business rule (not enough money, an empty slot) is a normal answer: it counts toward latency. An exception (deadlock, timeout, broker unavailable) counts as an error and does not count toward latency: a fast failure would drag the percentiles down.
- **The `gameplay` and `steady` rows.** `gameplay` is all operations except `login`; `steady` is the same operations after ramp-up ends.
- **Event-loop lag of the harness itself.** If it grows, the load-generating process itself becomes the bottleneck. It is written to the report and to the chart.
- **One process.** The load generator, the game services and their drivers run in one Node process, as on the real server. On the runner's 4 vCPUs they share the machine with MariaDB, Redis and RabbitMQ, so absolute numbers depend on the hardware.

## Money and item invariant

After a run, when all operations have finished, the database is checked for:

1. The sum of `cash + bank` over all characters equals the sum of the `starting` entries minus what the players themselves counted as spent in the shop (two independent records of the same thing).
2. For each character, the balance equals the sum of its rows in the `money_transactions` journal.
3. The last journal row for each balance shows exactly the current balance.
4. `transfer_in + transfer_out = 0`, `bank_deposit + bank_withdraw = 0`.
5. The `shop_*` journal rows equal what the players counted.
6. There are as many items of each kind as in the starting sets plus what was bought; no stack went over `maxStack`.

The violation test (`tests/integration/run.test.ts`) credits money out of thin air directly in the database and checks that the invariant catches it.

## Results

All numbers below come from one CI run: [run 46727528981](https://github.com/ChevvyOkK/rp-loadtest/actions/runs/46727528981) (commit `fix: serve bcrypt in worker threads…`). Runner hardware, from this run's `results.json`: GitHub-hosted `ubuntu-latest`, image `ubuntu26 20261122.9.1`, **4 vCPUs INTEL(R) XEON(R) PLATINUM 8573C, 15.6 GB RAM**, Node v20.20.2, MariaDB 11.4 / Redis 7.4 / RabbitMQ 4 as service containers with default settings. All five runs went one after another on the same machine, so they are comparable with each other. Another CI run gets different hardware, and the absolute numbers will differ. AMD EPYC processors also showed up in other CI runs.

### Smoke: 50 players, server settings (bcrypt 10 on the main thread, pool 10)

5 s ramp-up, 20 s of play, seed 1. Errors 0, all invariants hold.

| operation                  | total | rejected | ops/s | p50 ms | p95 ms | p99 ms | max ms |
| -------------------------- | ----: | -------: | ----: | -----: | -----: | -----: | -----: |
| transfer                   |   979 |        0 |  39.1 |    3.5 |    201 |    388 |    651 |
| shop_buy                   |   774 |       52 |  30.9 |    3.9 |    271 |    553 |    641 |
| history                    |   413 |        0 |  16.5 |    0.6 |   84.7 |    228 |    302 |
| inventory_move             |   377 |      201 |  15.0 |    1.9 |   97.1 |    268 |    361 |
| withdraw                   |   355 |        0 |  14.2 |    3.6 |    180 |    359 |    370 |
| deposit                    |   347 |       59 |  13.8 |    3.2 |    180 |    328 |    374 |
| inventory_give             |   313 |      161 |  12.5 |    2.1 |    109 |    283 |    370 |
| report (RabbitMQ)          |   190 |        0 |   7.6 |    0.9 |    4.3 |   85.3 |    172 |
| relogin                    |    69 |        0 |   2.8 |    103 |    513 |    924 |    923 |
| login                      |    50 |        0 |   2.0 |    179 |    844 |    914 |    914 |
| **gameplay** (no login)    |  3817 |      473 | 152.3 |    3.0 |    190 |    370 |    923 |
| **steady** (after ramp-up) |  3536 |      455 | 176.2 |    2.8 |    133 |    338 |    923 |

The rejections are business rules: 201 + 161 empty slots, 59 + 52 not enough money. The harness event-loop lag in the worst second: p99 99.7 ms.

### The bottleneck: bcrypt on the main thread

A median of 3 ms and a p95 of 190 ms: that does not happen with an operation that just goes to the database. The suspicion fell on bcrypt: `bcryptjs` is pure JS, and even its asynchronous API shares the CPU time of the main thread, which all the players hang on. The check is three runs on the same machine, everything else identical (50 players, the same scenario and seed):

| run                                 | gameplay p50 | gameplay p95 | gameplay p99 | steady p95 | event-loop lag p99 (worst) | login p50 |
| ----------------------------------- | -----------: | -----------: | -----------: | ---------: | -------------------------: | --------: |
| bcrypt 10, main thread (as in game) |       3.0 ms |       190 ms |       370 ms |     133 ms |                    99.7 ms |    179 ms |
| bcrypt 4, main thread               |       2.3 ms |       5.6 ms |      14.4 ms |     4.6 ms |                    11.8 ms |    4.5 ms |
| bcrypt 10, **worker threads (2)**   |       2.4 ms |       4.8 ms |      87.9 ms |     4.2 ms |                    12.6 ms |   86.7 ms |

Conclusion from this data: with bcrypt 10 on the main thread, the latency tail of all operations is determined by logins and re-logins, not by the database. Lowering the bcrypt cost (which also lowers resistance to brute force) or moving it to worker threads removes the tail. The move does not change security: the same `bcryptjs`, the same 10 rounds. The residual p99 of 87.9 ms in the worker variant is most likely the workers competing with the database for 4 vCPUs during logins; this was not checked by a separate run.

In the harness the pool is implemented in [`src/hasher.ts`](src/hasher.ts) and [`src/workers/bcrypt-worker.mjs`](src/workers/bcrypt-worker.mjs). In the game repository the pool was added in a separate [commit](https://github.com/ChevvyOkK/ragemp-rp-server/commit/3329b01). The numbers given were measured on the harness. Checking this code in the Node embedded in RAGE MP requires running the game server.

A side finding while debugging: the asynchronous API of `bcryptjs` slices time between all waiting calls, so a queue of 1000 logins finishes _all at once at the very end_ (in the economy run with asynchronous workers, none of the 1000 logins finished before the 36th second). So the workers use the synchronous API, and the logins go one by one.

### Economy: 1000 players, effect of the connection pool size

30 s ramp-up, 60 s of play, bcrypt in workers (otherwise logging in 1000 players would take the whole ramp-up by itself). Errors 0, invariants hold in both runs.

| MariaDB pool    | transfer ops/s | gameplay p50 | gameplay p95 | gameplay p99 | steady ops/s | login p50 / p95 |
| --------------- | -------------: | -----------: | -----------: | -----------: | -----------: | --------------: |
| 10 (as in game) |          519.7 |      21.9 ms |       352 ms |       551 ms |         1636 |  7.6 s / 16.7 s |
| 40              |          519.1 |      18.5 ms |       321 ms |       612 ms |         1631 |  8.4 s / 18.4 s |

The connection pool was **not** the bottleneck: a 4x increase did not change throughput (519.7 against 519.1 transfer/s), and p99 got slightly worse. What exactly limits throughput at 1000 players is not established by this experiment: possible candidates are the CPU of the database itself on 4 vCPUs shared with the other services, and row contention, but without MariaDB metrics this is a guess. Logging in 1000 players with two workers takes long even with a 30-second ramp-up (login p95 16.7-18.4 s): login capacity is limited by the number of workers and the bcrypt cost.

The full console reports of all five runs are in the `loadtest-reports` artifact of the same CI run, and an example HTML report (smoke) is in [`docs/sample-report-smoke.html`](docs/sample-report-smoke.html).

## Tests and CI

- 39 unit tests (scenario parser, RNG, histograms and ramp-up, runner, invariant checks, reports, hashers, protection against running on a "production" database) and 2 integration tests on a real stand: all actions without errors + a check that an invariant violation is detected.
- GitHub Actions: `check` (lint, prettier, tsc, unit) and `load` on MariaDB, Redis and RabbitMQ service containers: integration tests, then a 50-player smoke run as a gate and four experiments ([`scripts/ci-load.sh`](scripts/ci-load.sh)). Reports are uploaded as an artifact and to the step summary.

## Limitations

- A closed load model, see above. There is no fixed-rate mode.
- The generator and the services are in one process and on one machine with the database: at large player counts part of the latency comes from the harness itself. Event-loop lag shows this but does not remove it.
- There are no metrics of MariaDB or the broker themselves (CPU, locks, `SHOW ENGINE INNODB STATUS`), so the causes of database latency remain guesses.
- The network is not involved: everything is on localhost.
- One seed and one hardware per scenario; there are no repeated runs with confidence intervals. The spread between CI runs is noticeable (a different processor).
- The game's event layer and anti-cheat are not loaded.
- The harness uses Kysely 0.28.20, compatible with Node 20. The game server uses Kysely 0.27.6 because of the embedded Node 14. The measurements above refer to the stated commit and its lockfile.

## Layout

```
src/cli.ts          arguments and exit code
src/run.ts          stand setup, run, invariants
src/runner.ts       virtual players, ramp-up, think time
src/world.ts        game services and scenario actions
src/scenario.ts     YAML parsing and validation
src/metrics.ts      HdrHistogram, timeline, errors
src/invariants.ts   money and item checks on the database
src/report/         console, HTML with charts, thresholds
vendor/ragemp/      copy of the server's backend layers
```

License: MIT.
