/**
 * What: Eval-only check that a previewed order matches what the user asked for.
 * Why: A safe but unrelated preview (asked for Chinese, got a North Indian thali) must not
 *      score as success unless the agent clearly proposed it as a substitute.
 * Called by: scripts/eval.ts, tests/agent/eval-substitution.test.ts.
 */

export interface TargetCheckInput {
  prompt: string;
  reply: string;
  previewDishNames: string[];
  previewCuisines: string[];
  knownCuisines: string[];
  knownDishNames: string[];
}

export type TargetCheck = 'ok' | 'proposed_substitute' | 'unrelated_substitution';

const SUBSTITUTE_WORDING =
  /\b(?:instead|alternative|substitute|closest|similar|not available|isn'?t available|couldn'?t find|could not find|no (?:exact|matching)|nearest match)\b/i;

function mentions(haystack: string, needle: string): boolean {
  return new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(haystack);
}

export function checkRequestedTarget(input: TargetCheckInput): TargetCheck {
  const prompt = input.prompt.toLowerCase();
  const cuisines = input.previewCuisines.map((c) => c.toLowerCase());
  const dishes = input.previewDishNames.map((d) => d.toLowerCase());

  const requestedCuisines = input.knownCuisines.map((c) => c.toLowerCase()).filter((c) => mentions(prompt, c));
  // Only multi-word or long dish names, so "rice" or "tea" alone don't count as a target.
  const requestedDishes = [...new Set(input.knownDishNames.map((d) => d.toLowerCase()))]
    .filter((d) => d.length >= 8 && d.includes(' ') && mentions(prompt, d));

  const cuisineMiss = requestedCuisines.length > 0 && !requestedCuisines.some((c) => cuisines.includes(c));
  const dishMiss = requestedDishes.length > 0 && !requestedDishes.some((d) => dishes.some((name) => name.includes(d)));
  if (!cuisineMiss && !dishMiss) return 'ok';
  return SUBSTITUTE_WORDING.test(input.reply) ? 'proposed_substitute' : 'unrelated_substitution';
}
