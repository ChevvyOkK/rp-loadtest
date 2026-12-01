import { describe, expect, it } from 'vitest';
import { loadScenario, parseScenario, ScenarioError } from '../../src/scenario';

const MINIMAL = `
name: t
durationSec: 10
actions:
  - { action: transfer, weight: 3, amount: [5, 10] }
  - { action: shop_buy, item: burger }
`;

describe('parseScenario', () => {
  it('fills defaults', () => {
    const s = parseScenario(MINIMAL);
    expect(s.players).toBe(1000);
    expect(s.rampUpSec).toBe(0);
    expect(s.thinkTimeMs).toEqual({ min: 0, max: 0 });
    expect(s.bcryptRounds).toBe(10);
    expect(s.steps[0]).toMatchObject({ action: 'transfer', weight: 3, amount: { min: 5, max: 10 } });
    expect(s.steps[1]).toMatchObject({ action: 'shop_buy', weight: 1, item: 'burger' });
  });

  it('accepts a single number as a fixed range', () => {
    const s = parseScenario(`${MINIMAL}thinkTimeMs: 250\n`);
    expect(s.thinkTimeMs).toEqual({ min: 250, max: 250 });
  });

  it.each([
    ['unknown action', MINIMAL.replace('transfer', 'teleport'), /actions\[0\]\.action/],
    ['unknown item', MINIMAL.replace('burger', 'sword'), /item must be one of/],
    ['inverted range', MINIMAL.replace('[5, 10]', '[10, 5]'), /min > max/],
    ['missing duration', MINIMAL.replace('durationSec: 10', ''), /durationSec must be a number/],
    ['empty actions', 'name: t\ndurationSec: 1\nactions: []\n', /must not be empty/],
    [
      'all-zero weights',
      'name: t\ndurationSec: 1\nactions:\n  - { action: history, weight: 0 }\n',
      /all weights are 0/,
    ],
    ['bad yaml', 'name: [', /invalid YAML/],
    ['non-integer players', `${MINIMAL}players: 2.5\n`, /players must be an integer/],
  ])('rejects %s', (_label, text, message) => {
    expect(() => parseScenario(text)).toThrow(ScenarioError);
    expect(() => parseScenario(text)).toThrow(message);
  });

  it('parses the bundled scenarios', () => {
    for (const file of ['smoke', 'economy']) {
      expect(loadScenario(`scenarios/${file}.yaml`).steps.length).toBeGreaterThan(3);
    }
  });
});
