import { describe, expect, it } from 'vitest';
import { Recorder } from '../../src/metrics';

describe('Recorder', () => {
  it('computes percentiles of completed operations', () => {
    const recorder = new Recorder(0);
    for (let i = 1; i <= 100; i++) recorder.record('transfer', i, 'ok', 500);
    const { ops, total } = recorder.snapshot(10);

    expect(ops).toHaveLength(1);
    // HdrHistogram with 3 significant digits: within 0.1% of the exact value.
    expect(ops[0]!.p50).toBeCloseTo(50, 0);
    expect(ops[0]!.p95).toBeCloseTo(95, 0);
    expect(ops[0]!.p99).toBeCloseTo(99, 0);
    expect(ops[0]!.max).toBeCloseTo(100, 0);
    expect(total.throughput).toBeCloseTo(10, 5);
  });

  it('counts rejections in latency and errors outside it', () => {
    const recorder = new Recorder(0);
    recorder.record('transfer', 10, 'ok', 0);
    recorder.record('transfer', 20, 'rejected', 0, 'insufficient_funds');
    recorder.record('transfer', 5000, 'error', 0, 'ER_LOCK_DEADLOCK: deadlock');
    const snap = recorder.snapshot(1);

    expect(snap.total).toMatchObject({ count: 3, ok: 1, rejected: 1, errors: 1 });
    expect(snap.total.max).toBeCloseTo(20, 0);
    expect(snap.rejections).toEqual([{ op: 'transfer', reason: 'insufficient_funds', count: 1 }]);
    expect(snap.errorMessages).toEqual([{ op: 'transfer', message: 'ER_LOCK_DEADLOCK: deadlock', count: 1 }]);
  });

  it('keeps login out of the gameplay figures', () => {
    const recorder = new Recorder(0);
    recorder.record('login', 900, 'ok', 0);
    recorder.record('history', 4, 'ok', 0);
    const snap = recorder.snapshot(1);

    expect(snap.total.count).toBe(2);
    expect(snap.gameplay.count).toBe(1);
    expect(snap.gameplay.max).toBeCloseTo(4, 0);
  });

  it('separates the steady state from the ramp-up', () => {
    // Ramp-up is the first 2 seconds.
    const recorder = new Recorder(0, 2000);
    recorder.record('history', 400, 'ok', 1000);
    for (let i = 0; i < 10; i++) recorder.record('history', 2, 'ok', 3000);
    const snap = recorder.snapshot(4);

    expect(snap.gameplay.count).toBe(11);
    expect(snap.steady.count).toBe(10);
    expect(snap.steady.max).toBeCloseTo(2, 0);
    // 10 operations over the 2 s after the ramp-up.
    expect(snap.steady.throughput).toBeCloseTo(5, 5);
  });

  it('buckets by second and keeps gauges', () => {
    const recorder = new Recorder(10_000);
    recorder.record('history', 3, 'ok', 10_100);
    recorder.record('history', 3, 'ok', 10_900);
    recorder.record('history', 3, 'error', 12_050, 'boom');
    recorder.sample(12_100, 7, 1.5);
    const { timeline } = recorder.snapshot(3);

    expect(timeline.map((b) => [b.second, b.completed, b.errors])).toEqual([
      [0, 2, 0],
      [2, 1, 1],
    ]);
    expect(timeline[1]).toMatchObject({ activePlayers: 7, loopLagP99Ms: 1.5 });
  });

  it('bounds the number of distinct error messages', () => {
    const recorder = new Recorder(0);
    for (let i = 0; i < 200; i++) recorder.record('x', 1, 'error', 0, `unique ${i}`);
    expect(recorder.snapshot(1).errorMessages.length).toBeLessThanOrEqual(51);
  });
});
