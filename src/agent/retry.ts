/**
 * What: 429 retry helper with exponential backoff and daily-quota fail-fast detection.
 * Why: Prevents serverless 504 timeouts on exhausted RPD while smoothing transient RPM spikes.
 * Called by: src/agent/providers.ts, tests/agent/quota-guard.test.ts.
 */

export const DEFAULT_RETRY_DELAYS_MS = [5000, 15000, 30000, 45000];
export const PROD_RETRY_DELAYS_MS = [2000];

export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? (err as { statusCode?: unknown }).statusCode
      : typeof err === 'object' && err !== null && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
  if (status === 429) return true;
  return /\b429\b|resource_exhausted|rate[\s_-]*limit|too many requests|quota exceeded/i.test(
    msg,
  );
}

/**
 * Daily quota (RPD) exhaustion will NOT clear in seconds; retrying only burns
 * serverless execution time (causing HTTP 504 timeouts on Vercel). Fail fast!
 */
export function isDailyQuotaError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /requests per day|free_tier_requests|perday|per_day|retry in\s+\d+h/i.test(msg);
}

export async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  opts?: {
    delaysMs?: number[];
    onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
  },
): Promise<{ value: T; retries429: number }> {
  const delays = opts?.delaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let retries429 = 0;

  for (let attempt = 0; ; attempt++) {
    try {
      const value = await fn();
      return { value, retries429 };
    } catch (err) {
      if (!isRateLimitError(err) || isDailyQuotaError(err) || attempt >= delays.length) {
        throw err;
      }
      const delayMs = delays[attempt];
      retries429 += 1;
      opts?.onRetry?.(attempt + 1, delayMs, err);
      await sleep(delayMs);
    }
  }
}
