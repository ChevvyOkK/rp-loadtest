import type { OpStats } from '../metrics';
import type { RunResult } from './results';

const ms = (value: number): string => (value >= 100 ? value.toFixed(0) : value.toFixed(1));

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map((row) => row[col]!.length)));
  return rows
    .map((row, i) => {
      const line = row
        .map((cell, col) => (col === 0 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!)))
        .join('  ');
      return i === 0 ? `${line}\n${widths.map((w) => '-'.repeat(w)).join('  ')}` : line;
    })
    .join('\n');
}

export function opRow(stats: OpStats): string[] {
  return [
    stats.name,
    String(stats.count),
    String(stats.rejected),
    String(stats.errors),
    stats.throughput.toFixed(1),
    ms(stats.p50),
    ms(stats.p95),
    ms(stats.p99),
    ms(stats.max),
  ];
}

export const OP_HEADER = [
  'operation',
  'count',
  'rejected',
  'errors',
  'ops/s',
  'p50 ms',
  'p95 ms',
  'p99 ms',
  'max ms',
];

export function renderConsole(result: RunResult): string {
  const { snapshot, options, hardware } = result;
  const lines: string[] = [];

  lines.push(
    `Scenario ${result.scenario.name}: ${options.players} players, ramp-up ${options.rampUpSec}s, ` +
      `steady ${options.durationSec}s, DB pool ${options.dbPoolSize}, bcrypt ${options.bcryptRounds} (${options.hasher}), seed ${options.seed}`,
  );
  lines.push(
    `Host: ${hardware.cpuCores} x ${hardware.cpuModel}, ${hardware.memoryGb} GB RAM, Node ${hardware.node}`,
  );
  lines.push(`Elapsed ${snapshot.elapsedSec.toFixed(1)}s\n`);

  lines.push(
    table([
      OP_HEADER,
      ...snapshot.ops.map(opRow),
      opRow(snapshot.gameplay),
      opRow(snapshot.steady),
      opRow(snapshot.total),
    ]),
  );
  lines.push(
    '\n"rejected" = business refusal (insufficient funds, full inventory): a normal answer, counted in latency.',
  );
  lines.push('"errors" = exceptions (deadlock, timeout, broker down): counted, excluded from latency.');
  lines.push('"gameplay" = every operation except login; "steady" = gameplay after the ramp-up.');

  if (snapshot.errorMessages.length > 0) {
    lines.push('\nErrors:');
    for (const e of snapshot.errorMessages.slice(0, 10)) lines.push(`  ${e.count} x [${e.op}] ${e.message}`);
  }
  if (snapshot.rejections.length > 0) {
    lines.push('\nRejections:');
    for (const r of snapshot.rejections.slice(0, 10)) lines.push(`  ${r.count} x [${r.op}] ${r.reason}`);
  }

  lines.push('\nInvariants:');
  for (const check of result.invariants) {
    const mark = check.ok ? 'PASS' : 'FAIL';
    lines.push(`  ${mark}  ${check.name}: expected ${check.expected}, got ${check.actual}`);
  }
  if (result.thresholds.length > 0) {
    lines.push('\nThresholds:');
    for (const t of result.thresholds) {
      lines.push(`  ${t.ok ? 'PASS' : 'FAIL'}  ${t.name}: ${Number(t.actual.toFixed(4))} (limit ${t.limit})`);
    }
  }
  const lag = Math.max(0, ...snapshot.timeline.map((b) => b.loopLagP99Ms));
  lines.push(`\nHarness event-loop lag, worst p99 of any second: ${ms(lag)} ms`);
  lines.push(result.passed ? '\nRESULT: PASSED' : '\nRESULT: FAILED');
  return lines.join('\n');
}
