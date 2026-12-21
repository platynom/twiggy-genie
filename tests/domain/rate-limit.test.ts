import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  rateLimitResponse,
  resetRateLimitsForTest,
} from '@/lib/rate-limit';

beforeEach(() => {
  resetRateLimitsForTest();
});

describe('per-IP rate limiter', () => {
  it('allows requests up to limit and returns 429 JSON above limit', async () => {
    const t0 = 1_000_000;
    expect(checkRateLimit('eval_token', '1.2.3.4', 2, t0).allowed).toBe(true);
    expect(checkRateLimit('eval_token', '1.2.3.4', 2, t0 + 100).allowed).toBe(true);
    const blocked = checkRateLimit('eval_token', '1.2.3.4', 2, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);

    const res = rateLimitResponse(blocked);
    expect(res.status).toBe(429);
    const body = (await res.json()) as {
      error_code: string;
      message: string;
      next_step: string;
    };
    expect(body.error_code).toBe('RATE_LIMIT_EXCEEDED');
    expect(body.next_step.length).toBeGreaterThan(0);
  });

  it('isolates different IPs and resets after 60s window', () => {
    const t0 = 2_000_000;
    expect(checkRateLimit('mcp', '10.0.0.1', 1, t0).allowed).toBe(true);
    expect(checkRateLimit('mcp', '10.0.0.1', 1, t0 + 1000).allowed).toBe(false);
    // Different IP is unaffected
    expect(checkRateLimit('mcp', '10.0.0.2', 1, t0 + 1000).allowed).toBe(true);
    // After window expires, first IP resets
    expect(checkRateLimit('mcp', '10.0.0.1', 1, t0 + 60_001).allowed).toBe(true);
  });

  it('enforces per-user chat_user limit independently across users', () => {
    const t0 = 3_000_000;
    for (let i = 0; i < 20; i++) {
      expect(checkRateLimit('chat_user', 'user-a', 20, t0 + i * 100).allowed).toBe(true);
    }
    expect(checkRateLimit('chat_user', 'user-a', 20, t0 + 2500).allowed).toBe(false);
    // Different user is completely unaffected
    expect(checkRateLimit('chat_user', 'user-b', 20, t0 + 2500).allowed).toBe(true);
  });
});
