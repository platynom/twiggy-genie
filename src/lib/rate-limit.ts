/**
 * What: Per-key sliding-window in-memory rate limiter returning clear 429 JSON.
 * Why: Protects /api/eval/token, /mcp, and per-user /api/chat quota from abuse.
 * Called by: src/app/api/eval/token/route.ts, src/app/mcp/route.ts, src/app/api/chat/route.ts.
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60 * 1000;
const buckets = new Map<string, Bucket>();

function pruneExpired(nowMs: number): void {
  if (buckets.size < 500) return;
  for (const [key, b] of buckets.entries()) {
    if (nowMs >= b.resetAt) {
      buckets.delete(key);
    }
  }
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export function checkRateLimit(
  scope: string,
  ip: string,
  limitPerMin: number,
  nowMs: number = Date.now(),
): RateLimitResult {
  pruneExpired(nowMs);
  const key = `${scope}:${ip}`;
  const current = buckets.get(key);

  if (!current || nowMs >= current.resetAt) {
    buckets.set(key, { count: 1, resetAt: nowMs + WINDOW_MS });
    return {
      allowed: true,
      limit: limitPerMin,
      remaining: Math.max(0, limitPerMin - 1),
      retryAfterSec: 0,
    };
  }

  if (current.count >= limitPerMin) {
    const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000));
    return {
      allowed: false,
      limit: limitPerMin,
      remaining: 0,
      retryAfterSec,
    };
  }

  current.count += 1;
  return {
    allowed: true,
    limit: limitPerMin,
    remaining: Math.max(0, limitPerMin - current.count),
    retryAfterSec: 0,
  };
}

/** True when this key has already used up its window. Counts nothing. */
export function isRateLimited(scope: string, ip: string, limitPerMin: number, nowMs: number = Date.now()): RateLimitResult | null {
  const current = buckets.get(`${scope}:${ip}`);
  if (!current || nowMs >= current.resetAt || current.count < limitPerMin) return null;
  return { allowed: false, limit: limitPerMin, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)) };
}

export function resetRateLimitsForTest(): void {
  buckets.clear();
}

export function rateLimitResponse(
  result: RateLimitResult,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      error_code: 'RATE_LIMIT_EXCEEDED',
      message: `Rate limit exceeded (${result.limit} requests/minute). Retry after ${result.retryAfterSec}s.`,
      next_step: `Wait ${result.retryAfterSec} seconds and retry the request.`,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(result.retryAfterSec),
        ...extraHeaders,
      },
    },
  );
}
