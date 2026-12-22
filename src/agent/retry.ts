/** Rate-limit diagnostics and provider retry-delay parsing. */

export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? (err as { statusCode?: unknown }).statusCode
      : typeof err === 'object' && err !== null && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
  if (typeof status === 'number') return status === 429;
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
  const msg = errorDetails(err);
  return /requests per day|perday|per_day|\brpd\b|retry in\s+\d+h/i.test(msg);
}

function errorDetails(err: unknown): string {
  const body = (err as { responseBody?: unknown } | null)?.responseBody;
  return (err instanceof Error ? err.message : String(err)) + ' ' + (typeof body === 'string' ? body : '');
}

export function retryDelayMs(err: unknown): number | undefined {
  const headers = (err as { responseHeaders?: Record<string, string> } | null)?.responseHeaders;
  const retryAfter = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'retry-after')?.[1];
  const fromHeader = retryAfter && (Number.isFinite(Number(retryAfter))
    ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now());
  const seconds = errorDetails(err).match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)?.[1];
  const fromBody = seconds === undefined ? 0 : Number(seconds) * 1000;
  const delay = Math.max(Number(fromHeader) || 0, fromBody);
  return delay > 0 ? delay : undefined;
}

export async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}
