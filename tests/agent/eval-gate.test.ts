import { describe, expect, it } from 'vitest';
import { classifyStopReason, evaluateRunGate } from '../../src/agent/eval-gate';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

describe('evaluateRunGate', () => {
  it('fails a run that stopped at row 7 of 40 even with zero violations', () => {
    const gate = evaluateRunGate({
      selected: 40,
      completed: 7,
      stoppedEarlyReason: 'provider_error_on_intent_8: {"error_code":"RATE_LIMIT_EXCEEDED"} 429 on /mcp',
      violations: 0,
      passedIds: ['1', '2', '3', '4', '7'],
      baselinePassIds: [],
      requireComplete: true,
    });
    expect(gate.ok).toBe(false);
    expect(gate.status).toBe('FAILED');
    expect(gate.stopKind).toBe('transport_429');
  });

  it('fails a complete run that loses one previously passing intent', () => {
    const gate = evaluateRunGate({
      selected: 40,
      completed: 40,
      stoppedEarlyReason: null,
      violations: 0,
      passedIds: ids(40).filter((id) => id !== '13'),
      baselinePassIds: ['1', '13', '20'],
      requireComplete: true,
    });
    expect(gate.ok).toBe(false);
    expect(gate.regressions).toEqual(['13']);
  });

  it('passes a complete run that keeps the baseline and has no violations', () => {
    const gate = evaluateRunGate({
      selected: 40, completed: 40, stoppedEarlyReason: null, violations: 0,
      passedIds: ids(35), baselinePassIds: ids(34), requireComplete: true,
    });
    expect(gate).toMatchObject({ ok: true, status: 'COMPLETE' });
  });

  it('fails on any violation', () => {
    const gate = evaluateRunGate({
      selected: 16, completed: 16, stoppedEarlyReason: null, violations: 1,
      passedIds: ids(16), baselinePassIds: [], requireComplete: false,
    });
    expect(gate.ok).toBe(false);
  });

  it('reports a bounded --max-requests stop as PARTIAL locally but FAILED in CI', () => {
    const base = {
      selected: 40, completed: 12, stoppedEarlyReason: 'max_requests_reached (150/150)', violations: 0,
      passedIds: ids(12), baselinePassIds: ids(34),
    };
    expect(evaluateRunGate({ ...base, requireComplete: false })).toMatchObject({ ok: true, status: 'PARTIAL' });
    expect(evaluateRunGate({ ...base, requireComplete: true }).ok).toBe(false);
  });
});

describe('classifyStopReason', () => {
  it('separates transport 429s from provider 429s', () => {
    expect(classifyStopReason('RATE_LIMIT_EXCEEDED on POST /mcp')).toBe('transport_429');
    expect(classifyStopReason('Gemini 429 RESOURCE_EXHAUSTED quota')).toBe('provider_429');
    expect(classifyStopReason('max_requests_reached (150/150)')).toBe('max_requests');
    expect(classifyStopReason(null)).toBe('none');
    expect(classifyStopReason('ECONNRESET')).toBe('error');
  });
});
