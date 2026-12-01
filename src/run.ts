import { collectFacts, evaluateInvariants } from './invariants';
import { Recorder } from './metrics';
import { detectHardware, evaluateThresholds, isPassed, type RunResult } from './report/results';
import { runScenario } from './runner';
import type { Scenario } from './scenario';
import { seedPlayers } from './seed';
import { connectStand, migrate, resetStand, type StandConfig } from './stand';
import { createWorld } from './world';

export interface Overrides {
  players?: number;
  rampUpSec?: number;
  durationSec?: number;
}

/** Wipes the stand, seeds the players, drives the scenario and checks the invariants. */
export async function executeRun(
  base: Scenario,
  stand: StandConfig,
  overrides: Overrides,
  seed: number,
  log: (line: string) => void = () => undefined,
): Promise<RunResult> {
  const scenario: Scenario = {
    ...base,
    players: overrides.players ?? base.players,
    rampUpSec: overrides.rampUpSec ?? base.rampUpSec,
    durationSec: overrides.durationSec ?? base.durationSec,
  };
  // Every player needs someone to send money and items to.
  if (scenario.players < 2) throw new Error('At least 2 players are needed');

  const connected = await connectStand(stand);
  try {
    log('Migrating and resetting the stand');
    await migrate(connected.db);
    await resetStand(connected);

    log(`Seeding ${scenario.players} players`);
    const seeded = await seedPlayers(connected.db, scenario.players, scenario.bcryptRounds);
    const world = await createWorld(connected, seeded, scenario.bcryptRounds);

    log('Running');
    const startedAt = new Date().toISOString();
    const recorder = new Recorder(Date.now());
    const snapshot = await runScenario({
      scenario,
      players: world.players,
      seed,
      recorder,
      login: world.login,
      logout: world.logout,
      actions: world.actions,
    });
    await world.close();

    log('Checking invariants');
    const invariants = evaluateInvariants(await collectFacts(connected.db, scenario.players), world.tally);
    const thresholds = evaluateThresholds(scenario.thresholds, snapshot);
    return {
      scenario,
      options: {
        players: scenario.players,
        rampUpSec: scenario.rampUpSec,
        durationSec: scenario.durationSec,
        seed,
        dbPoolSize: stand.dbPoolSize,
      },
      startedAt,
      hardware: detectHardware(),
      snapshot,
      invariants,
      thresholds,
      passed: isPassed(invariants, thresholds),
    };
  } finally {
    await connected.close();
  }
}
