import { describe, expect, it } from 'vitest';
import { Recorder } from '../../src/metrics';
import { renderConsole } from '../../src/report/console';
import { escapeHtml, lineChart, renderHtml } from '../../src/report/html';
import { evaluateThresholds, isPassed, type RunResult } from '../../src/report/results';
import { parseScenario } from '../../src/scenario';

function sampleResult(passed = true): RunResult {
  const recorder = new Recorder(0);
  for (let i = 1; i <= 50; i++) recorder.record('transfer', i, 'ok', i * 100);
  recorder.record('transfer', 1, 'error', 0, '<script>alert(1)</script>');
  recorder.sample(1000, 4, 2);
  const snapshot = recorder.snapshot(5);
  const scenario = parseScenario(
    'name: demo\ndurationSec: 5\nthresholds: { maxP95Ms: 10 }\nactions:\n  - { action: history }\n',
  );
  const thresholds = evaluateThresholds(scenario.thresholds, snapshot);
  const invariants = [
    { name: 'money_conserved', description: 'd', ok: passed, expected: 1, actual: passed ? 1 : 2 },
  ];
  return {
    scenario,
    options: {
      players: 4,
      rampUpSec: 1,
      durationSec: 5,
      seed: 1,
      dbPoolSize: 10,
      bcryptRounds: 10,
      hasher: 'inline' as const,
    },
    startedAt: '2026-01-01T00:00:00.000Z',
    hardware: { cpuModel: 'Test CPU', cpuCores: 4, memoryGb: 16, platform: 'linux', node: 'v20', runner: '' },
    snapshot,
    invariants,
    thresholds,
    passed: isPassed(invariants, thresholds),
  };
}

describe('thresholds', () => {
  it('fails when gameplay p95 exceeds the limit', () => {
    const [check] = sampleResult().thresholds;
    expect(check).toMatchObject({ name: 'p95 ms', limit: 10, ok: false });
  });
});

describe('reports', () => {
  it('console report lists operations, invariants and the verdict', () => {
    const text = renderConsole(sampleResult(false));
    expect(text).toContain('transfer');
    expect(text).toContain('FAIL  money_conserved');
    expect(text).toContain('RESULT: FAILED');
  });

  it('html report is self-contained and escapes error text', () => {
    const html = renderHtml(sampleResult());
    expect(html).toContain('<svg');
    expect(html).not.toMatch(/<script|src="http|href="http/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('draws one polyline per series and survives a single data point', () => {
    const svg = lineChart('t', 'u', [0], [{ label: 'a', color: 'red', values: [0] }]);
    expect(svg.match(/<polyline/g)).toHaveLength(1);
    expect(svg).not.toContain('NaN');
    expect(escapeHtml('a&b')).toBe('a&amp;b');
  });
});
