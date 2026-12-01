import { describe, expect, it } from 'vitest';
import { Recorder } from '../../src/metrics';
import { runScenario, type ActionHandler } from '../../src/runner';
import { parseScenario, type ActionName } from '../../src/scenario';

const scenario = parseScenario(`
name: t
players: 6
rampUpSec: 0.3
durationSec: 0.6
thinkTimeMs: [10, 20]
actions:
  - { action: history, weight: 3 }
  - { action: deposit, weight: 1 }
`);

const ok: ActionHandler<number> = async () => ({ status: 'ok' });
const handlers = (overrides: Partial<Record<ActionName, ActionHandler<number>>> = {}) =>
  new Proxy({ ...overrides } as Record<ActionName, ActionHandler<number>>, {
    get: (target, key: ActionName) => target[key] ?? ok,
  });

describe('runScenario', () => {
  it('logs every player in once and runs until the deadline', async () => {
    const logins: number[] = [];
    const logouts: number[] = [];
    const snap = await runScenario({
      scenario,
      players: [0, 1, 2, 3, 4, 5],
      seed: 1,
      recorder: new Recorder(Date.now()),
      login: async (p) => {
        logins.push(p);
        return { status: 'ok' };
      },
      logout: (p) => logouts.push(p),
      actions: handlers(),
    });

    expect(logins.sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(logouts.sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(snap.elapsedSec).toBeGreaterThanOrEqual(0.85);
    expect(snap.elapsedSec).toBeLessThan(2);
    expect(snap.ops.find((o) => o.name === 'login')!.count).toBe(6);
    expect(snap.gameplay.count).toBeGreaterThan(20);
    expect(snap.total.errors).toBe(0);
  });

  it('records rejections and exceptions separately, and a failed login ends the player', async () => {
    const snap = await runScenario({
      scenario,
      players: [0, 1, 2, 3, 4, 5],
      seed: 1,
      recorder: new Recorder(Date.now()),
      // Player 0 cannot log in; the others can.
      login: async (p) => (p === 0 ? { status: 'rejected', reason: 'banned' } : { status: 'ok' }),
      logout: () => undefined,
      actions: handlers({
        history: async () => {
          throw Object.assign(new Error('deadlock\nsecond line'), { code: 'ER_LOCK_DEADLOCK' });
        },
        deposit: async () => ({ status: 'rejected', reason: 'insufficient_funds' }),
      }),
    });

    expect(snap.rejections.map((r) => r.reason).sort()).toEqual(['banned', 'insufficient_funds']);
    expect(snap.errorMessages[0]).toMatchObject({ op: 'history', message: 'ER_LOCK_DEADLOCK: deadlock' });
    expect(snap.ops.find((o) => o.name === 'login')).toMatchObject({ rejected: 1, ok: 5 });
  });
});
