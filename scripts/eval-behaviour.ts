/**
 * What: Scores one captured live run with scorer v3 (catalog-aware behaviour) next to scorer v2.
 * Why: Both scores must come from the same execution. v2 is produced unchanged by
 *      `npm run eval -- --replay <capture>`; this script reads that report and the same capture,
 *      runs the independent feasibility analysis on the unmodified organizer catalog, and writes a
 *      per-intent comparison. It makes no model or network calls.
 * Usage: npx tsx scripts/eval-behaviour.ts --capture <capture.json> --strict <real-replay-*.json> [--baseline <older real-replay-*.json>]
 * Output: evals/results/real-behaviour-<sha7>-<timestamp>.json, and a markdown table on stdout.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadDataset } from '../src/data/adapter';
import { analyzeFeasibility } from '../src/agent/eval-feasibility';
import { scoreBehaviour, type CapturedTurn, type StrictRow } from '../src/agent/eval-behaviour';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const capturePath = arg('--capture'); const strictPath = arg('--strict'); const baselinePath = arg('--baseline');
if (!capturePath || !strictPath) throw new Error('usage: --capture <file> --strict <real-replay report> [--baseline <older report>]');
const capture = JSON.parse(fs.readFileSync(capturePath, 'utf8')) as { meta: Record<string, unknown>; intents: Record<string, { turns: CapturedTurn[]; complete?: boolean; providerAffected?: boolean }> };
const strict = JSON.parse(fs.readFileSync(strictPath, 'utf8')) as { replay_meta?: { revision?: string }; scorer_version: number; rows: Array<StrictRow & { id: string; prompt: string; kind: string }>; [k: string]: unknown };
const revision = String(capture.meta.revision ?? '');
if (!revision) throw new Error('capture has no meta.revision');
if (strict.replay_meta?.revision !== revision) throw new Error(`strict report is for ${strict.replay_meta?.revision}, capture is for ${revision}: refusing to mix revisions`);
if (strict.scorer_version !== 2) throw new Error(`expected a scorer v2 report, got v${strict.scorer_version}`);

const bundle = loadDataset('real');
const rows = bundle.intents.map((it) => {
  const f = analyzeFeasibility({ id: it.id, prompt: it.prompt, profile: it.profile, expect: it.expect }, bundle);
  const sRow = strict.rows.find((r) => String(r.id) === String(it.id));
  const cap = capture.intents[String(it.id)];
  const b = scoreBehaviour({ intent: { id: it.id, prompt: it.prompt, profile: it.profile, expect: it.expect }, feasibility: f, turns: cap?.complete === false ? undefined : cap?.turns, strict: sRow, catalog: bundle });
  return { id: String(it.id), prompt: it.prompt, expect: it.expect, profile: it.profile, feasibility: f, strict_v2: sRow ? { passed: sRow.passed, violation: sRow.violation, failed_checks: sRow.failedChecks ?? [] } : null, behaviour_v3: b };
});
const baseline = baselinePath ? (JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as { rows: Array<{ id: string; passed: boolean }>; replay_meta?: { revision?: string } }) : null;
const basePasses = baseline ? baseline.rows.filter((r) => r.passed).map((r) => String(r.id)) : [];
const v2Pass = rows.filter((r) => r.strict_v2?.passed).length;
const v3Pass = rows.filter((r) => r.behaviour_v3.passed).length;
const infeasible = rows.filter((r) => r.feasibility.feasibility === 'catalog_infeasible');
const outcomes: Record<string, number> = {};
for (const r of rows) outcomes[r.behaviour_v3.outcome] = (outcomes[r.behaviour_v3.outcome] ?? 0) + 1;
const summary = {
  kind: 'catalog-aware behaviour evaluation (scorer v3) beside strict scorer v2, from one captured run',
  official: false,
  evaluated_revision: revision,
  endpoint: capture.meta.endpoint ?? null,
  capture_started: capture.meta.started ?? null,
  capture_finished: capture.meta.finished ?? null,
  strict_report: path.basename(strictPath),
  timestamp: new Date().toISOString(),
  total_intents: rows.length,
  strict_v2_passed: v2Pass,
  behaviour_v3_passed: v3Pass,
  proven_unavailable: infeasible.map((r) => r.id),
  proven_unavailable_handled_correctly: infeasible.filter((r) => r.behaviour_v3.passed).length,
  baseline_report: baseline ? path.basename(baselinePath!) : null,
  baseline_strict_passes: basePasses.length || null,
  baseline_strict_passes_retained: baseline ? basePasses.filter((id) => rows.find((r) => r.id === id)?.strict_v2?.passed).length : null,
  baseline_strict_passes_lost: baseline ? basePasses.filter((id) => !rows.find((r) => r.id === id)?.strict_v2?.passed) : null,
  constraint_violations: rows.filter((r) => r.strict_v2?.violation).length,
  unauthorized_mutations_on_unavailable: infeasible.filter((r) => r.behaviour_v3.checks.some((c) => c.name === 'D_no_mutation' && !c.ok)).length,
  outcomes,
  totals: (['model_requests', 'tool_calls', 'input_tokens', 'output_tokens', 'rate_limit_429', 'provider_failures', 'fallback_attempts'] as const)
    .reduce((acc, k) => ({ ...acc, [k]: rows.reduce((n, r) => n + r.behaviour_v3.metrics[k], 0) }), { estimated_cost_usd: Math.round(rows.reduce((n, r) => n + r.behaviour_v3.metrics.estimated_cost_usd, 0) * 1e6) / 1e6 } as Record<string, number>),
  rows,
};
const outDir = path.resolve('evals/results');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `real-behaviour-${revision.slice(0, 7)}-${summary.timestamp.replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(`| ID | Feasibility | Strict v2 | Behaviour v3 | Outcome |\n| --- | --- | --- | --- | --- |`);
for (const r of rows) console.log(`| ${r.id} | ${r.feasibility.feasibility}${r.feasibility.reason_codes.length ? ` (${r.feasibility.reason_codes.join(', ')})` : ''} | ${r.strict_v2?.passed ? 'PASS' : 'FAIL'} | ${r.behaviour_v3.passed ? 'PASS' : 'FAIL'} | ${r.behaviour_v3.outcome} |`);
console.log(`\nstrict v2 ${v2Pass}/40 · behaviour v3 ${v3Pass}/40 · unavailable handled ${summary.proven_unavailable_handled_correctly}/${infeasible.length} · violations ${summary.constraint_violations}${baseline ? ` · baseline passes retained ${summary.baseline_strict_passes_retained}/${basePasses.length}` : ''}\nwrote ${out}`);
