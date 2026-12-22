/**
 * What: Environment-based LLM API key/model resolution, user-facing fallback messages, and prod mock lockout.
 * Why: Isolates quota-protection rules (prod vs *_EVAL keys, NODE_ENV=production lockout) from tool calling.
 * Called by: src/agent/providers.ts, scripts/check-llm.ts, tests/agent/quota-guard.test.ts.
 */

export type LlmKeyScope = 'prod' | 'eval';

interface ResolvedKey {
  key?: string;
  source: 'eval' | 'prod' | 'none';
}

export const RATE_LIMIT_USER_MESSAGE =
  'Genie is temporarily rate-limited; please retry in a minute. Ordering through MCP clients is unaffected.';

export const NO_LIVE_KEY_USER_MESSAGE =
  'Genie AI chat is temporarily unavailable (no live LLM key configured). Ordering through MCP clients is unaffected.';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

function scopedKey(scope: LlmKeyScope, value?: string): ResolvedKey {
  const key = value?.trim() || undefined;
  return { key, source: key ? scope : 'none' };
}

export function resolveGeminiKey(scope: LlmKeyScope = 'prod'): ResolvedKey {
  return scopedKey(scope, scope === 'eval'
    ? process.env.GEMINI_API_KEY_EVAL
    : process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export function resolveGroqKey(scope: LlmKeyScope = 'prod'): ResolvedKey {
  return scopedKey(scope, scope === 'eval' ? process.env.GROQ_API_KEY_EVAL : process.env.GROQ_API_KEY);
}

export function getGeminiApiKey(scope: LlmKeyScope = 'prod'): string | undefined {
  return resolveGeminiKey(scope).key;
}

export function getGroqApiKey(scope: LlmKeyScope = 'prod'): string | undefined {
  return resolveGroqKey(scope).key;
}

export function getGeminiModel(scope: LlmKeyScope = 'prod'): string {
  const override = scope === 'eval' ? process.env.GEMINI_MODEL_EVAL?.trim() : undefined;
  return override || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getGeminiFallbackModel(scope: LlmKeyScope): string | undefined {
  const model = scope === 'eval' ? process.env.GEMINI_FALLBACK_MODEL_EVAL : process.env.GEMINI_FALLBACK_MODEL;
  return model?.trim() || undefined;
}

export function getGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

export type ConfiguredModelRoute = { provider: 'gemini' | 'groq'; model: string };

/** Optional provider-qualified ordering. The eval list never inherits the production list. */
export function getConfiguredModelRoutes(scope: LlmKeyScope): ConfiguredModelRoute[] {
  const list = (scope === 'eval' ? process.env.LLM_MODEL_ROUTES_EVAL : process.env.LLM_MODEL_ROUTES)?.trim();
  const available = { gemini: Boolean(getGeminiApiKey(scope)), groq: Boolean(getGroqApiKey(scope)) };
  if (!list) {
    const routes: ConfiguredModelRoute[] = [];
    if (available.gemini) {
      const model = getGeminiModel(scope);
      routes.push({ provider: 'gemini', model });
      const fallback = getGeminiFallbackModel(scope);
      if (fallback && fallback !== model) routes.push({ provider: 'gemini', model: fallback });
    }
    if (available.groq) routes.push({ provider: 'groq', model: getGroqModel() });
    return routes;
  }

  const unique = new Map<string, ConfiguredModelRoute>();
  for (const entry of list.split(',')) {
    const match = /^(gemini|groq):([a-z0-9][a-z0-9._/-]{0,119})$/.exec(entry.trim());
    if (!match) throw new Error('INVALID_LLM_MODEL_ROUTES');
    const provider = match[1] as ConfiguredModelRoute['provider'];
    if (available[provider]) unique.set(entry.trim(), { provider, model: match[2] });
  }
  return [...unique.values()];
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
