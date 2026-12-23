/**
 * What: Run-completeness gate shared by scripts/eval.ts and scripts/external-eval.ts.
 * Why: A run that stops early (e.g. a transport 429 at row 7) or silently loses a
 *      previously passing intent must not exit 0, even when it saw zero violations.
 * Called by: scripts/eval.ts, scripts/external-eval.ts, tests/agent/eval-gate.test.ts.
 */

import fs from 'node:fs';

export type StopKind = 'none' | 'max_requests' | 'transport_429' | 'provider_429' | 'error';

/** Classifies why a run stopped so transport (our server) and provider (LLM) 429s stay separate. */
export function classifyStopReason(reason: string | null): StopKind {
  if (!reason) return 'none';
  const r = reason.toLowerCase();
  if (r.startsWith('max_requests')) return 'max_requests';
  // Our own rate limiter answers with error_code RATE_LIMIT_EXCEEDED (src/lib/rate-limit.ts).
  if (r.includes('rate_limit_exceeded') || (r.includes('429') && (r.includes('/mcp') || r.includes('/api/')))) {
    return 'transport_429';
  }
  if (r.includes('429') || r.includes('quota') || r.includes('resource_exhausted') || r.includes('rate limit')) {
    return 'provider_429';
  }
  return 'error';
}

export interface RunGateInput {
  selected: number;
  completed: number;
  stoppedEarlyReason: string | null;
  violations: number;
  passedIds: string[];
  /** IDs that must keep passing (regression floor). Empty = no floor. */
  baselinePassIds: string[];
  /** When true (CI), a bounded --max-requests stop also fails. */
  requireComplete: boolean;
}

export interface RunGateResult {
  ok: boolean;
  status: 'COMPLETE' | 'PARTIAL' | 'FAILED';
  stopKind: StopKind;
  regressions: string[];
  reasons: string[];
}

export function evaluateRunGate(input: RunGateInput): RunGateResult {
  const reasons: string[] = [];
  const stopKind = classifyStopReason(input.stoppedEarlyReason);
  const incomplete = input.completed < input.selected;
  const passed = new Set(input.passedIds.map(String));
  const regressions = input.baselinePassIds.map(String).filter((id) => !passed.has(id));

  if (input.violations > 0) reasons.push(`${input.violations} constraint violation(s)`);
  if (incomplete) {
    const why = input.stoppedEarlyReason ? ` (${stopKind}: ${input.stoppedEarlyReason})` : '';
    const boundedOk = stopKind === 'max_requests' && !input.requireComplete;
    if (!boundedOk) reasons.push(`incomplete run: ${input.completed}/${input.selected} rows completed${why}`);
  }
  // Only judge regressions over rows that actually ran in a bounded partial run.
  if (regressions.length > 0 && !(incomplete && stopKind === 'max_requests' && !input.requireComplete)) {
    reasons.push(`regressed previously passing IDs: ${regressions.join(', ')}`);
  }

  const ok = reasons.length === 0;
  const status: RunGateResult['status'] = !ok ? 'FAILED' : incomplete ? 'PARTIAL' : 'COMPLETE';
  return { ok, status, stopKind, regressions, reasons };
}

/** Reads a JSON array of passing IDs (e.g. evals/baselines/organizer-mock-pass-ids.json). */
export function loadBaselineIds(filePath: string | undefined): string[] {
  if (!filePath) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error(`Baseline ${filePath} must be a JSON array of IDs`);
  return raw.map(String);
}
