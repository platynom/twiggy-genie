/**
 * What: CLI flag parsers for eval budget guards (--max-requests, --intents).
 * Why: Keeps live eval runs bounded so they cannot exhaust daily API quota.
 * Called by: scripts/eval.ts, scripts/external-eval.ts, unit tests.
 */

/**
 * Pure CLI argument parsers for eval budget guards (`--max-requests N`, `--intents 1-25`).
 */

export function getArgValue(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === flag && argv[i + 1]) return argv[i + 1];
    if (token.startsWith(`${flag}=`)) return token.slice(flag.length + 1);
  }
  return undefined;
}

/**
 * Parses `--intents` specs such as `"1-25"`, `"5"`, or `"1,5,10-12"`.
 * Returns `null` if no filter was supplied (run all intents).
 */
export function parseIntentFilter(spec?: string): Set<string> | null {
  const cleaned = spec?.trim();
  if (!cleaned) return null;

  const selected = new Set<string>();
  const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (Number.isInteger(start) && Number.isInteger(end) && start > 0 && end >= start) {
        for (let i = start; i <= end; i++) {
          selected.add(String(i));
        }
        continue;
      }
    }
    selected.add(part);
  }
  return selected.size > 0 ? selected : null;
}

/**
 * Parses `--max-requests N`. Defaults to `defaultLive` (150) for live runs
 * and `Number.POSITIVE_INFINITY` for mock runs.
 */
export function parseMaxRequests(
  argv: string[],
  mode: 'live' | 'mock',
  defaultLive = 150,
): number {
  const raw = getArgValue(argv, '--max-requests');
  if (raw === undefined) {
    return mode === 'live' ? defaultLive : Number.POSITIVE_INFINITY;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid --max-requests value "${raw}". Expected a positive integer.`);
  }
  return n;
}
