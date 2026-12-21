/**
 * What: Environment-based LLM API key/model resolution, user-facing fallback messages, and prod mock lockout.
 * Why: Isolates quota-protection rules (prod vs *_EVAL keys, NODE_ENV=production lockout) from tool calling.
 * Called by: src/agent/providers.ts, scripts/check-llm.ts, tests/agent/quota-guard.test.ts.
 */

export type LlmKeyScope = 'prod' | 'eval';

interface ResolvedKey {
  key?: string;
  source: 'eval' | 'prod' | 'none';
  warnedFallback: boolean;
}

export const RATE_LIMIT_USER_MESSAGE =
  'Genie is temporarily rate-limited; please retry in a minute. Ordering through MCP clients is unaffected.';

export const NO_LIVE_KEY_USER_MESSAGE =
  'Genie AI chat is temporarily unavailable (no live LLM key configured). Ordering through MCP clients is unaffected.';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

let geminiEvalWarned = false;
let groqEvalWarned = false;

export function resetEvalFallbackWarningsForTest(): void {
  geminiEvalWarned = false;
  groqEvalWarned = false;
}

function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function resolveGeminiKey(scope: LlmKeyScope = 'prod'): ResolvedKey {
  const prodKey =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    undefined;
  if (scope === 'eval') {
    const evalKey = process.env.GEMINI_API_KEY_EVAL?.trim() || undefined;
    if (evalKey) return { key: evalKey, source: 'eval', warnedFallback: false };
    if (prodKey) {
      if (!geminiEvalWarned) {
        geminiEvalWarned = true;
        console.warn(
          '[WARNING] GEMINI_API_KEY_EVAL is not set; falling back to production GEMINI_API_KEY for evals. ' +
            'Use a separate key from a DIFFERENT Google Cloud project so evals cannot drain live-site quota.',
        );
      }
      return { key: prodKey, source: 'prod', warnedFallback: true };
    }
    return { key: undefined, source: 'none', warnedFallback: false };
  }
  return prodKey
    ? { key: prodKey, source: 'prod', warnedFallback: false }
    : { key: undefined, source: 'none', warnedFallback: false };
}

export function resolveGroqKey(scope: LlmKeyScope = 'prod'): ResolvedKey {
  const prodKey = process.env.GROQ_API_KEY?.trim() || undefined;
  if (scope === 'eval') {
    const evalKey = process.env.GROQ_API_KEY_EVAL?.trim() || undefined;
    if (evalKey) return { key: evalKey, source: 'eval', warnedFallback: false };
    if (prodKey) {
      if (!groqEvalWarned) {
        groqEvalWarned = true;
        console.warn(
          '[WARNING] GROQ_API_KEY_EVAL is not set; falling back to production GROQ_API_KEY for evals. ' +
            'Use a separate Groq API key for evals so evals cannot drain live-site quota.',
        );
      }
      return { key: prodKey, source: 'prod', warnedFallback: true };
    }
    return { key: undefined, source: 'none', warnedFallback: false };
  }
  return prodKey
    ? { key: prodKey, source: 'prod', warnedFallback: false }
    : { key: undefined, source: 'none', warnedFallback: false };
}

export function getGeminiApiKey(scope: LlmKeyScope = 'prod'): string | undefined {
  return resolveGeminiKey(scope).key;
}

export function getGroqApiKey(scope: LlmKeyScope = 'prod'): string | undefined {
  return resolveGroqKey(scope).key;
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

export function hasLiveLlmKey(scope: LlmKeyScope = 'prod'): boolean {
  return Boolean(getGeminiApiKey(scope) || getGroqApiKey(scope));
}

/**
 * HARD LOCKOUT: Mock provider can NEVER be enabled when `NODE_ENV === 'production'`.
 * Outside production, mock is used when explicitly requested or when no live key exists.
 */
export function canUseMockProvider(opts?: {
  forceProvider?: 'mock' | 'live';
  scope?: LlmKeyScope;
}): boolean {
  if (isProductionEnv()) return false;
  if (opts?.forceProvider === 'live') return false;
  if (opts?.forceProvider === 'mock') return true;
  if (process.env.GENIE_PROVIDER === 'mock') return true;
  return !hasLiveLlmKey(opts?.scope ?? 'prod');
}
