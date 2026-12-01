import os from 'node:os';
import type { HasherKind } from '../hasher';
import type { Check } from '../invariants';
import type { Snapshot } from '../metrics';
import type { Scenario, Thresholds } from '../scenario';

export interface Hardware {
  cpuModel: string;
  cpuCores: number;
  memoryGb: number;
  platform: string;
  node: string;
  /** GitHub Actions identifies its runner in these variables; empty on a developer machine. */
  runner: string;
}

export interface ThresholdCheck {
  name: string;
  limit: number;
  actual: number;
  ok: boolean;
}

export interface RunOptions {
  players: number;
  rampUpSec: number;
  durationSec: number;
  seed: number;
  dbPoolSize: number;
  bcryptRounds: number;
  hasher: HasherKind;
}

export interface RunResult {
  scenario: Scenario;
  options: RunOptions;
  startedAt: string;
  hardware: Hardware;
  snapshot: Snapshot;
  invariants: Check[];
  thresholds: ThresholdCheck[];
  /** The run found no invariant violation and stayed inside every threshold. */
  passed: boolean;
}

export function detectHardware(env: Record<string, string | undefined> = process.env): Hardware {
  const cpus = os.cpus();
  const runner = [env.RUNNER_OS, env.RUNNER_ARCH, env.ImageOS && `image ${env.ImageOS}`, env.ImageVersion]
    .filter(Boolean)
    .join(' ');
  return {
    cpuModel: cpus[0]?.model.trim() ?? 'unknown',
    cpuCores: cpus.length,
    memoryGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    platform: `${os.platform()} ${os.release()}`,
    node: process.version,
    runner,
  };
}

export function evaluateThresholds(limits: Thresholds, snapshot: Snapshot): ThresholdCheck[] {
  const checks: ThresholdCheck[] = [];
  const { total, gameplay } = snapshot;
  const errorRate = total.count > 0 ? total.errors / total.count : 0;

  if (limits.maxErrorRate !== undefined) {
    checks.push({
      name: 'error rate',
      limit: limits.maxErrorRate,
      actual: errorRate,
      ok: errorRate <= limits.maxErrorRate,
    });
  }
  if (limits.maxP95Ms !== undefined) {
    checks.push({
      name: 'p95 ms',
      limit: limits.maxP95Ms,
      actual: gameplay.p95,
      ok: gameplay.p95 <= limits.maxP95Ms,
    });
  }
  if (limits.maxP99Ms !== undefined) {
    checks.push({
      name: 'p99 ms',
      limit: limits.maxP99Ms,
      actual: gameplay.p99,
      ok: gameplay.p99 <= limits.maxP99Ms,
    });
  }
  return checks;
}

export function isPassed(invariants: Check[], thresholds: ThresholdCheck[]): boolean {
  return invariants.every((check) => check.ok) && thresholds.every((check) => check.ok);
}
