import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Recorder, Snapshot } from './metrics';
import { createRng, intInRange, pickWeighted } from './random';
import type { ActionName, Scenario, Step } from './scenario';

/** What an action reports when it ran to completion. An exception means failure instead. */
export type ActionOutcome = { status: 'ok' } | { status: 'rejected'; reason: string };

export type ActionHandler<P> = (player: P, step: Step, rng: () => number) => Promise<ActionOutcome>;

export interface RunOptions<P> {
  scenario: Scenario;
  players: P[];
  seed: number;
  recorder: Recorder;
  login: (player: P) => Promise<ActionOutcome>;
  logout: (player: P) => void;
  actions: Record<ActionName, ActionHandler<P>>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Closed-loop load: every virtual player waits for its operation to finish, thinks, and only then sends
 * the next one. Under overload the offered rate therefore drops instead of piling up requests, so the
 * latency percentiles understate what an open-loop (fixed arrival rate) test would show.
 */
export async function runScenario<P>(options: RunOptions<P>): Promise<Snapshot> {
  const { scenario, players, recorder } = options;
  const weights = scenario.steps.map((step) => step.weight);
  const startedAt = Date.now();
  const deadline = startedAt + (scenario.rampUpSec + scenario.durationSec) * 1000;
  const startSpacingMs = (scenario.rampUpSec * 1000) / players.length;
  let active = 0;

  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  const sampler = setInterval(() => {
    // The gauge is the harness's own event-loop lag: when it grows, the process is the bottleneck
    // and latencies are inflated by the harness, not only by the services under test.
    recorder.sample(Date.now(), active, loopDelay.percentile(99) / 1e6);
    loopDelay.reset();
  }, 1000);

  const timed = async (op: string, run: () => Promise<ActionOutcome>): Promise<boolean> => {
    const t0 = performance.now();
    try {
      const outcome = await run();
      const latency = performance.now() - t0;
      if (outcome.status === 'ok') recorder.record(op, latency, 'ok', Date.now());
      else recorder.record(op, latency, 'rejected', Date.now(), outcome.reason);
      return outcome.status === 'ok';
    } catch (err) {
      recorder.record(op, performance.now() - t0, 'error', Date.now(), errorText(err));
      return false;
    }
  };

  const play = async (player: P, index: number): Promise<void> => {
    const rng = createRng(options.seed + index);
    await sleep(Math.round(index * startSpacingMs));
    if (Date.now() >= deadline) return;

    active++;
    try {
      if (!(await timed('login', () => options.login(player)))) return;
      while (Date.now() < deadline) {
        const step = scenario.steps[pickWeighted(rng, weights)]!;
        await timed(step.action, () => options.actions[step.action](player, step, rng));
        const think = intInRange(rng, scenario.thinkTimeMs);
        await sleep(Math.min(think, Math.max(0, deadline - Date.now())));
      }
      options.logout(player);
    } finally {
      active--;
    }
  };

  try {
    await Promise.all(players.map((player, index) => play(player, index)));
  } finally {
    clearInterval(sampler);
    loopDelay.disable();
  }
  return recorder.snapshot((Date.now() - startedAt) / 1000);
}

// First line only: driver errors carry long multi-line SQL and stack details.
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? `${String((err as { code: unknown }).code)}: `
      : '';
  return `${code}${message.split('\n')[0] ?? ''}`.slice(0, 200);
}
