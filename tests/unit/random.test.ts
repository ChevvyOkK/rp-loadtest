import { describe, expect, it } from 'vitest';
import { createRng, intInRange, pickWeighted } from '../../src/random';

describe('rng', () => {
  it('replays the same sequence for the same seed', () => {
    const a = createRng(7);
    const b = createRng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(createRng(8)()).not.toBe(createRng(7)());
  });

  it('keeps values inside [0, 1) and ranges inclusive', () => {
    const rng = createRng(1);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      seen.add(intInRange(rng, { min: 3, max: 6 }));
    }
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
  });

  it('picks in proportion to the weights and never picks weight 0', () => {
    const rng = createRng(42);
    const counts = [0, 0, 0];
    for (let i = 0; i < 20000; i++) counts[pickWeighted(rng, [1, 0, 3])]!++;
    expect(counts[1]).toBe(0);
    expect(counts[2]! / counts[0]!).toBeGreaterThan(2.7);
    expect(counts[2]! / counts[0]!).toBeLessThan(3.3);
  });
});
