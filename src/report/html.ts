import type { Bucket } from '../metrics';
import { OP_HEADER, opRow } from './console';
import type { RunResult } from './results';

export const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

interface Series {
  label: string;
  color: string;
  values: number[];
}

const W = 720;
const H = 220;
const PAD = { left: 52, right: 12, top: 12, bottom: 28 };

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) if (value <= step * magnitude) return step * magnitude;
  return 10 * magnitude;
}

/** One SVG line chart over seconds of the run. Colors come from CSS variables, so it follows the theme. */
export function lineChart(title: string, unit: string, seconds: number[], series: Series[]): string {
  const top = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const last = Math.max(1, seconds.length - 1);
  const x = (i: number): number => PAD.left + (i / last) * (W - PAD.left - PAD.right);
  const y = (v: number): number => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const yy = y(top * f);
      return (
        `<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${yy}" y2="${yy}" class="grid"/>` +
        `<text x="${PAD.left - 6}" y="${yy + 4}" text-anchor="end" class="tick">${Number((top * f).toPrecision(3))}</text>`
      );
    })
    .join('');
  const xTicks = [0, 0.5, 1]
    .map((f) => {
      const i = Math.round(f * last);
      return `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="tick">${seconds[i] ?? 0}s</text>`;
    })
    .join('');
  const lines = series
    .map((s) => {
      const points = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      return `<polyline points="${points}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
    })
    .join('');
  const legend = series
    .map((s) => `<span class="key"><i style="background:${s.color}"></i>${escapeHtml(s.label)}</span>`)
    .join('');

  return `<figure><figcaption>${escapeHtml(title)} <small>${escapeHtml(unit)}</small></figcaption>
<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(title)}">${grid}${xTicks}${lines}</svg>
<div class="legend">${legend}</div></figure>`;
}

function charts(timeline: Bucket[]): string {
  if (timeline.length === 0) return '<p>No data.</p>';
  const seconds = timeline.map((b) => b.second);
  return [
    lineChart('Throughput', 'operations per second', seconds, [
      { label: 'completed', color: 'var(--c1)', values: timeline.map((b) => b.completed) },
      { label: 'errors', color: 'var(--c2)', values: timeline.map((b) => b.errors) },
    ]),
    lineChart('Latency p95 per second', 'ms, all operations', seconds, [
      { label: 'p95', color: 'var(--c1)', values: timeline.map((b) => b.p95Ms) },
    ]),
    lineChart('Active virtual players', 'players', seconds, [
      { label: 'logged in', color: 'var(--c3)', values: timeline.map((b) => b.activePlayers) },
    ]),
    lineChart('Harness event-loop lag p99', 'ms', seconds, [
      { label: 'lag p99', color: 'var(--c2)', values: timeline.map((b) => b.loopLagP99Ms) },
    ]),
  ].join('\n');
}

const row = (cells: string[], tag = 'td'): string =>
  `<tr>${cells.map((c, i) => `<${tag}${i > 0 ? ' class="num"' : ''}>${escapeHtml(c)}</${tag}>`).join('')}</tr>`;

export function renderHtml(result: RunResult): string {
  const { snapshot, options, hardware, scenario } = result;
  const verdict = result.passed ? 'PASSED' : 'FAILED';
  const opsTable = [
    row(OP_HEADER, 'th'),
    ...[...snapshot.ops, snapshot.gameplay, snapshot.steady, snapshot.total].map((s) => row(opRow(s))),
  ].join('');
  const invariants = result.invariants
    .map(
      (c) =>
        `<tr class="${c.ok ? 'ok' : 'bad'}"><td>${c.ok ? 'PASS' : 'FAIL'}</td><td>${escapeHtml(c.name)}</td>` +
        `<td class="num">${c.expected}</td><td class="num">${c.actual}</td><td>${escapeHtml(c.description)}</td></tr>`,
    )
    .join('');
  const thresholds = result.thresholds
    .map(
      (t) =>
        `<tr class="${t.ok ? 'ok' : 'bad'}"><td>${t.ok ? 'PASS' : 'FAIL'}</td><td>${escapeHtml(t.name)}</td>` +
        `<td class="num">${Number(t.actual.toFixed(4))}</td><td class="num">${t.limit}</td></tr>`,
    )
    .join('');
  const problems = [
    ...snapshot.errorMessages.map(
      (e) => `<li>${e.count} x [${escapeHtml(e.op)}] ${escapeHtml(e.message)}</li>`,
    ),
  ].join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>rp-loadtest: ${escapeHtml(scenario.name)}</title>
<style>
:root{--bg:#fff;--fg:#1c2330;--muted:#5d6878;--line:#dde2ea;--card:#f6f8fb;--c1:#2563eb;--c2:#dc2626;--c3:#059669;--ok:#047857;--bad:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#10151d;--fg:#e6ebf2;--muted:#9aa6b6;--line:#2a3340;--card:#171e29;--c1:#60a5fa;--c2:#f87171;--c3:#34d399;--ok:#34d399;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;padding:24px 16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:860px;margin:0 auto}h1{font-size:1.5rem;margin:0 0 4px}h2{font-size:1.1rem;margin:28px 0 8px}
.meta{color:var(--muted);margin:0 0 16px}.verdict{display:inline-block;padding:2px 10px;border-radius:6px;font-weight:700;color:#fff;background:${result.passed ? 'var(--ok)' : 'var(--bad)'}}
table{border-collapse:collapse;width:100%;font-size:.88rem;display:block;overflow-x:auto}th,td{padding:5px 9px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{color:var(--muted);font-weight:600}.num{text-align:right;font-variant-numeric:tabular-nums}tr.ok td:first-child{color:var(--ok);font-weight:700}tr.bad td:first-child{color:var(--bad);font-weight:700}
figure{margin:12px 0;padding:12px;background:var(--card);border:1px solid var(--line);border-radius:8px}figcaption{font-weight:600}figcaption small{color:var(--muted);font-weight:400}
svg{width:100%;height:auto}.grid{stroke:var(--line)}.tick{fill:var(--muted);font-size:11px}.legend{display:flex;gap:14px;font-size:.82rem;color:var(--muted)}.key i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}
</style></head><body><main>
<h1>${escapeHtml(scenario.name)} <span class="verdict">${verdict}</span></h1>
<p class="meta">${options.players} players, ramp-up ${options.rampUpSec}s, steady ${options.durationSec}s, DB pool ${options.dbPoolSize}, bcrypt ${options.bcryptRounds} (${options.hasher}), seed ${options.seed}.
Elapsed ${snapshot.elapsedSec.toFixed(1)}s, started ${escapeHtml(result.startedAt)}.<br>
${hardware.cpuCores} x ${escapeHtml(hardware.cpuModel)}, ${hardware.memoryGb} GB RAM, ${escapeHtml(hardware.platform)}, Node ${escapeHtml(hardware.node)}${hardware.runner ? `, runner: ${escapeHtml(hardware.runner)}` : ''}.</p>
<h2>Operations</h2><table>${opsTable}</table>
<p class="meta">Latency covers completed operations (ok and rejected). Errors are counted but excluded. Gameplay = everything except login; steady = gameplay after the ramp-up.</p>
${problems ? `<h2>Errors</h2><ul>${problems}</ul>` : ''}
<h2>Money and inventory invariants</h2><table><tr><th>result</th><th>check</th><th class="num">expected</th><th class="num">actual</th><th>meaning</th></tr>${invariants}</table>
${thresholds ? `<h2>Thresholds</h2><table><tr><th>result</th><th>metric</th><th class="num">actual</th><th class="num">limit</th></tr>${thresholds}</table>` : ''}
<h2>Timeline</h2>${charts(snapshot.timeline)}
</main></body></html>`;
}
