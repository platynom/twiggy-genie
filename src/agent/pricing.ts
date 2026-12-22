/**
 * What: USD per-1M-token pricing constants and cost estimator for eval runs.
 * Why: Centralizes cost math so eval reports stay reproducible and auditable.
 * Called by: scripts/eval.ts, scripts/external-eval.ts.
 */

/**
 * Token pricing constants (USD per 1M tokens) for eval cost estimation.
 * Sources (public standard API pricing at build time — re-verify before quoting in production):
 * - gemini-3.5-flash-lite: Google AI Studio / Google Cloud standard paid tier global ($0.30 input / $2.50 output per 1M tokens)
 *   https://ai.google.dev/gemini-api/docs/pricing
 * - gemini-2.5-flash: Google AI Studio paid tier standard pricing ($0.30 input / $2.50 output per 1M tokens)
 *   https://ai.google.dev/gemini-api/docs/pricing
 * - llama-3.3-70b-versatile: Groq Cloud pricing ($0.59 input / $0.79 output per 1M tokens)
 *   https://groq.com/pricing
 * - mock: Deterministic local mock provider ($0.00)
 */
export interface ModelPricing {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  'gemini-3.5-flash-lite': {
    inputUsdPerMillion: 0.3,
    outputUsdPerMillion: 2.5,
  },
  'gemini-3.1-flash-lite': {
    inputUsdPerMillion: 0.25,
    outputUsdPerMillion: 1.50,
  },
  'gemini-2.5-flash': {
    inputUsdPerMillion: 0.3,
    outputUsdPerMillion: 2.5,
  },
  'llama-3.3-70b-versatile': {
    inputUsdPerMillion: 0.59,
    outputUsdPerMillion: 0.79,
  },
  mock: {
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
  },
};

function findModelPricing(model: string): ModelPricing | undefined {
  if (Object.hasOwn(MODEL_PRICING, model)) return MODEL_PRICING[model];
  const lower = model.toLowerCase();
  const prefixKey = Object.keys(MODEL_PRICING).find(
    (k) => k !== 'mock' && lower.startsWith(k),
  );
  return prefixKey ? MODEL_PRICING[prefixKey] : undefined;
}

export function hasModelPricing(model: string): boolean {
  return findModelPricing(model) !== undefined;
}

export function lookupPricing(model: string): ModelPricing {
  return findModelPricing(model) ?? MODEL_PRICING.mock;
}

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const p = lookupPricing(model);
  const cost =
    (inputTokens / 1_000_000) * p.inputUsdPerMillion +
    (outputTokens / 1_000_000) * p.outputUsdPerMillion;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
