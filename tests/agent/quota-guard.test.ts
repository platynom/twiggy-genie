import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseIntentFilter, parseMaxRequests } from '@/agent/eval-args';
import { isDailyQuotaError, withRateLimitRetry } from '@/agent/retry';
import {
  canUseMockProvider,
  RATE_LIMIT_USER_MESSAGE,
  resolveGeminiKey,
  resolveGroqKey,
} from '@/agent/providers';

const ORIG_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIG_ENV };
  vi.restoreAllMocks();
});

describe('production mock lockout & separate eval keys', () => {
  it('NEVER allows mock provider when NODE_ENV=production', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    process.env.GENIE_PROVIDER = 'mock';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;

    expect(canUseMockProvider()).toBe(false);
    expect(canUseMockProvider({ forceProvider: 'mock' })).toBe(false);
    expect(canUseMockProvider({ scope: 'eval', forceProvider: 'mock' })).toBe(false);
  });

  it('allows mock outside production when requested or when no live key exists', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    expect(canUseMockProvider()).toBe(true);

    process.env.GEMINI_API_KEY = 'prod-key';
    expect(canUseMockProvider()).toBe(false);
    expect(canUseMockProvider({ forceProvider: 'mock' })).toBe(true);
  });

  it('isolates eval credentials even if only production keys exist', () => {
    process.env.GEMINI_API_KEY = 'prod-gemini';
    process.env.GEMINI_API_KEY_EVAL = 'eval-gemini';
    expect(resolveGeminiKey('prod').key).toBe('prod-gemini');
    expect(resolveGeminiKey('eval').key).toBe('eval-gemini');
    delete process.env.GEMINI_API_KEY_EVAL;
    expect(resolveGeminiKey('eval').source).toBe('none');
    process.env.GROQ_API_KEY = 'prod-groq';
    process.env.GROQ_API_KEY_EVAL = ' ';
    expect(resolveGroqKey('eval').source).toBe('none');
  });

  it('exports clear production rate-limit user message', () => {
    expect(RATE_LIMIT_USER_MESSAGE).toBe(
      'Genie is temporarily rate-limited; please retry in a minute. Ordering through MCP clients is unaffected.',
    );
  });

  it('fails fast without retrying on daily RPD quota exhaustion', async () => {
    const rpdErr = new Error(
      'Quota exceeded for metric: generate_content_free_tier_requests, limit: 500. Generate content requests per day limit exceeded. Please retry in 21h1m58s.',
    );
    expect(isDailyQuotaError(rpdErr)).toBe(true);
    expect(isDailyQuotaError(new Error('429 Too Many Requests per minute'))).toBe(false);

    let calls = 0;
    await expect(
      withRateLimitRetry(
        async () => {
          calls += 1;
          throw rpdErr;
        },
        { delaysMs: [10, 20] },
      ),
    ).rejects.toThrow(/free_tier_requests/);
    expect(calls).toBe(1);
  });
});

describe('eval budget guard CLI arg parsers', () => {
  it('parses --intents ranges, single IDs, and comma lists', () => {
    expect(parseIntentFilter(undefined)).toBeNull();
    const r = parseIntentFilter('1-3,10,20-21');
    expect(r).not.toBeNull();
    expect(Array.from(r!)).toEqual(['1', '2', '3', '10', '20', '21']);
  });

  it('parses --max-requests with default 150 for live and Infinity for mock', () => {
    expect(parseMaxRequests([], 'live')).toBe(150);
    expect(parseMaxRequests([], 'mock')).toBe(Number.POSITIVE_INFINITY);
    expect(parseMaxRequests(['--max-requests', '40'], 'live')).toBe(40);
    expect(parseMaxRequests(['--max-requests=25'], 'live')).toBe(25);
    expect(() => parseMaxRequests(['--max-requests=0'], 'live')).toThrow();
  });
});
