/**
 * Token pricing constants (USD per 1M tokens) for eval cost estimation.
 * Sources (public standard API pricing at build time — re-verify before quoting in production):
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

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const p = MODEL_PRICING[model] ?? MODEL_PRICING.mock;
  const cost =
    (inputTokens / 1_000_000) * p.inputUsdPerMillion +
    (outputTokens / 1_000_000) * p.outputUsdPerMillion;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
