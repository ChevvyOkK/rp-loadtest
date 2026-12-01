import { build, type Histogram } from 'hdr-histogram-js';

export type Outcome = 'ok' | 'rejected' | 'error';

export interface OpStats {
  name: string;
  count: number;
  ok: number;
  rejected: number;
  errors: number;
  /** Completed operations (ok + rejected) per second of the whole run. */
  throughput: number;
  /** Milliseconds. Histogram holds completed operations only, see Recorder.record. */
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface Bucket {
  /** Second since the start of the run. */
  second: number;
  completed: number;
  errors: number;
  p95Ms: number;
  activePlayers: number;
  loopLagP99Ms: number;
}

export interface Snapshot {
  elapsedSec: number;
  total: OpStats;
  /** Everything except login: login is bcrypt-bound, so it would hide the latency of the gameplay itself. */
  gameplay: OpStats;
  /** Gameplay operations completed after the ramp-up: all players are in, nobody is logging in en masse. */
  steady: OpStats;
  ops: OpStats[];
  timeline: Bucket[];
  errorMessages: Array<{ op: string; message: string; count: number }>;
  rejections: Array<{ op: string; reason: string; count: number }>;
}

interface OpState {
  histogram: Histogram;
  ok: number;
  rejected: number;
  errors: number;
}

interface BucketState {
  completed: number;
  errors: number;
  histogram: Histogram;
  activePlayers: number;
  loopLagP99Ms: number;
}

const MICROS = 1000;
const MAX_DISTINCT_MESSAGES = 50;

// Microsecond resolution with 3 significant digits: ~0.1% error at any magnitude, constant memory.
const newHistogram = (digits: 2 | 3 = 3): Histogram =>
  build({
    lowestDiscernibleValue: 1,
    highestTrackableValue: 2,
    numberOfSignificantValueDigits: digits,
    autoResize: true,
  });

export class Recorder {
  private readonly ops = new Map<string, OpState>();
  private readonly all = newHistogram();
  private allState = { ok: 0, rejected: 0, errors: 0 };
  private readonly gameplayHistogram = newHistogram();
  private gameplayState = { ok: 0, rejected: 0, errors: 0 };
  private readonly steadyHistogram = newHistogram();
  private steadyState = { ok: 0, rejected: 0, errors: 0 };
  private readonly buckets = new Map<number, BucketState>();
  private readonly errorMessages = new Map<string, number>();
  private readonly rejections = new Map<string, number>();

  constructor(
    private readonly startedAtMs: number,
    private readonly steadyFromMs: number = startedAtMs,
  ) {}

  /**
   * Only completed operations (ok and rejected) enter the latency histograms. A rejection is a normal
   * answer ("insufficient funds") and takes as long as any other. An exception says nothing about how
   * long a healthy request takes, and mixing fast failures in would pull the percentiles down.
   */
  record(op: string, latencyMs: number, outcome: Outcome, nowMs: number, detail?: string): void {
    const state = this.opState(op);
    const bucket = this.bucket(nowMs);

    const gameplay = op === 'login' ? undefined : this.gameplayState;
    const steady = gameplay && nowMs >= this.steadyFromMs ? this.steadyState : undefined;
    bucket.completed++;
    if (outcome === 'error') {
      state.errors++;
      this.allState.errors++;
      if (gameplay) gameplay.errors++;
      if (steady) steady.errors++;
      bucket.errors++;
      this.count(this.errorMessages, `${op}\u0000${detail ?? 'unknown'}`);
      return;
    }
    if (outcome === 'ok') {
      state.ok++;
      this.allState.ok++;
      if (gameplay) gameplay.ok++;
      if (steady) steady.ok++;
    } else {
      state.rejected++;
      this.allState.rejected++;
      if (gameplay) gameplay.rejected++;
      if (steady) steady.rejected++;
      this.count(this.rejections, `${op}\u0000${detail ?? 'unknown'}`);
    }

    const micros = Math.max(1, Math.round(latencyMs * MICROS));
    state.histogram.recordValue(micros);
    this.all.recordValue(micros);
    if (gameplay) this.gameplayHistogram.recordValue(micros);
    if (steady) this.steadyHistogram.recordValue(micros);
    bucket.histogram.recordValue(micros);
  }

  /** Gauges sampled once per second by the runner. */
  sample(nowMs: number, activePlayers: number, loopLagP99Ms: number): void {
    const bucket = this.bucket(nowMs);
    bucket.activePlayers = activePlayers;
    bucket.loopLagP99Ms = loopLagP99Ms;
  }

  snapshot(elapsedSec: number): Snapshot {
    const ops = [...this.ops.entries()]
      .map(([name, state]) => statsOf(name, state, state.histogram, elapsedSec))
      .sort((a, b) => b.count - a.count);
    const timeline = [...this.buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([second, b]) => ({
        second,
        completed: b.completed,
        errors: b.errors,
        p95Ms: b.histogram.totalCount > 0 ? b.histogram.getValueAtPercentile(95) / MICROS : 0,
        activePlayers: b.activePlayers,
        loopLagP99Ms: b.loopLagP99Ms,
      }));
    return {
      elapsedSec,
      total: statsOf('total', this.allState, this.all, elapsedSec),
      gameplay: statsOf('gameplay', this.gameplayState, this.gameplayHistogram, elapsedSec),
      steady: statsOf(
        'steady',
        this.steadyState,
        this.steadyHistogram,
        Math.max(0.001, elapsedSec - (this.steadyFromMs - this.startedAtMs) / 1000),
      ),
      ops,
      timeline,
      errorMessages: splitCounts(this.errorMessages).map(([op, message, count]) => ({ op, message, count })),
      rejections: splitCounts(this.rejections).map(([op, reason, count]) => ({ op, reason, count })),
    };
  }

  private opState(op: string): OpState {
    let state = this.ops.get(op);
    if (!state) {
      state = { histogram: newHistogram(), ok: 0, rejected: 0, errors: 0 };
      this.ops.set(op, state);
    }
    return state;
  }

  private bucket(nowMs: number): BucketState {
    const second = Math.max(0, Math.floor((nowMs - this.startedAtMs) / 1000));
    let bucket = this.buckets.get(second);
    if (!bucket) {
      bucket = { completed: 0, errors: 0, histogram: newHistogram(2), activePlayers: 0, loopLagP99Ms: 0 };
      this.buckets.set(second, bucket);
    }
    return bucket;
  }

  // Bounded: a bug that puts a unique id into every error message must not grow the map forever.
  private count(map: Map<string, number>, key: string): void {
    if (!map.has(key) && map.size >= MAX_DISTINCT_MESSAGES) key = `${key.split('\u0000')[0]}\u0000(other)`;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
}

function statsOf(
  name: string,
  counts: { ok: number; rejected: number; errors: number },
  histogram: Histogram,
  elapsedSec: number,
): OpStats {
  const completed = counts.ok + counts.rejected;
  const empty = histogram.totalCount === 0;
  return {
    name,
    count: completed + counts.errors,
    ok: counts.ok,
    rejected: counts.rejected,
    errors: counts.errors,
    throughput: elapsedSec > 0 ? completed / elapsedSec : 0,
    p50: empty ? 0 : histogram.getValueAtPercentile(50) / MICROS,
    p95: empty ? 0 : histogram.getValueAtPercentile(95) / MICROS,
    p99: empty ? 0 : histogram.getValueAtPercentile(99) / MICROS,
    max: empty ? 0 : histogram.maxValue / MICROS,
    mean: empty ? 0 : histogram.mean / MICROS,
  };
}

function splitCounts(map: Map<string, number>): Array<[string, string, number]> {
  return [...map.entries()]
    .map(([key, count]): [string, string, number] => {
      const [op = '', text = ''] = key.split('\u0000');
      return [op, text, count];
    })
    .sort((a, b) => b[2] - a[2]);
}
