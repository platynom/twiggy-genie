/**
 * What: Helper selecting the closest available tool-capable model ID from provider metadata.
 * Why: Gives actionable diagnostics when GEMINI_MODEL or GROQ_MODEL is unavailable.
 * Called by: scripts/check-llm.ts, unit tests.
 */

/**
 * Pure helper to pick the closest available tool-capable model ID when a configured
 * GEMINI_MODEL or GROQ_MODEL is missing from the provider's live model list.
 */
export function findClosestModel(target: string, available: string[]): string | null {
  if (available.length === 0) return null;
  const targetL = target.toLowerCase();
  if (available.some((m) => m.toLowerCase() === targetL)) {
    return available.find((m) => m.toLowerCase() === targetL) ?? null;
  }

  const targetTokens = new Set(targetL.split(/[^a-z0-9]+/).filter(Boolean));
  const scored = available.map((m) => {
    const ml = m.toLowerCase();
    const tokens = ml.split(/[^a-z0-9]+/).filter(Boolean);
    let score = 0;
    for (const t of tokens) {
      if (targetTokens.has(t)) score += 3;
    }
    if (ml.includes('flash') && targetL.includes('flash')) score += 2;
    if (ml.includes('llama') && targetL.includes('llama')) score += 2;
    if (ml.includes('versatile') && targetL.includes('versatile')) score += 2;
    // Slight preference for common prefix length
    let prefix = 0;
    while (prefix < Math.min(ml.length, targetL.length) && ml[prefix] === targetL[prefix]) {
      prefix += 1;
    }
    score += prefix * 0.1;
    return { model: m, score };
  });

  scored.sort((a, b) => b.score - a.score || a.model.localeCompare(b.model));
  return scored[0]?.model ?? null;
}

export function isLikelyGroqToolModel(modelId: string): boolean {
  const m = modelId.toLowerCase();
  if (/whisper|guard|tts|embed|vision-preview/.test(m)) return false;
  return /llama-3|llama3|qwen|mixtral|gemma2|deepseek|gpt-oss/.test(m);
}
