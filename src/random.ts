import type { Range } from './scenario';

/** Seeded generator (mulberry32): the same seed replays the same sequence of actions. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function intInRange(rng: () => number, { min, max }: Range): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Index of the picked entry; entries with weight 0 are never picked. */
export function pickWeighted(rng: () => number, weights: number[]): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let point = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    point -= weights[i]!;
    if (point < 0) return i;
  }
  // Floating point left a sliver at the end: fall back to the last entry that can be picked.
  return weights.map((w) => w > 0).lastIndexOf(true);
}
