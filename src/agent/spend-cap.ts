/**
 * What: Extracts a user-stated spending cap ("under ₹400", "400 tak") from a chat message.
 * Why: An explicit limit is a hard rule, not a preference. Genie keeps it in session state
 *      and passes it as max_total_inr so the SERVER rejects any edit, preview or order over it.
 * Called by: src/agent/loop.ts, tests/agent/spend-cap.test.ts.
 */

export type SpendCapUpdate = { kind: 'set'; maxTotalInr: number } | { kind: 'clear' } | { kind: 'none' };

const CURRENCY = String.raw`(?:rs\.?|inr|rupees?|₹)?\s*`;
const AMOUNT = String.raw`(\d{2,6})(?:\.\d{1,2})?`;
// Numbers followed by these units are times/distances/counts, not money ("under 30 minutes").
const NOT_MONEY = String.raw`(?!\s*(?:min|mins|minutes?|hrs?|hours?|km|kms|kilometers?|m\b|people|persons?|plates?|items?|pieces?|pcs))`;

const PATTERNS: RegExp[] = [
  // under / below / within / max / up to / budget ... 400
  new RegExp(
    String.raw`\b(?:under|below|less than|lesser than|within|max(?:imum)?|upto|up to|not more than|no more than|at most|cap(?:ped)? at|limit(?: of| is| to)?|budget(?: of| is| to)?)\s*(?:of\s*)?${CURRENCY}${AMOUNT}${NOT_MONEY}`,
    'i',
  ),
  // ₹400 max / 400 rupees max / 400 limit
  new RegExp(String.raw`${CURRENCY}${AMOUNT}\s*(?:rs\.?|rupees?|inr)?\s*(?:max(?:imum)?|limit|budget|cap)\b`, 'i'),
  // Hinglish: 400 tak / 400 se kam / 400 ke andar / 400 se zyada nahi / 400 se upar nahi
  new RegExp(
    String.raw`${CURRENCY}${AMOUNT}\s*(?:rs\.?|rupees?|rupaye|₹)?\s*(?:tak|ke andar|ke under|se kam|se zyada nahi|se jyada nahi|se upar nahi)\b`,
    'i',
  ),
];

const CLEAR =
  /\b(?:no (?:budget|limit|price limit|spending limit)|any price|price doesn'?t matter|budget doesn'?t matter|remove (?:the |my )?(?:limit|cap|budget)|ignore (?:the |my )?(?:limit|budget)|limit hata do|budget ki chinta mat karo)\b/i;

export function parseSpendCap(message: string): SpendCapUpdate {
  const text = message.replace(/,(?=\d{3}\b)/g, ''); // "1,500" -> "1500"
  if (CLEAR.test(text)) return { kind: 'clear' };
  for (const pattern of PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0) return { kind: 'set', maxTotalInr: value };
    }
  }
  return { kind: 'none' };
}

/** Tools that accept max_total_inr; Genie always injects the active cap into them. */
export const CAP_AWARE_TOOLS = new Set(['add_to_cart', 'preview_order', 'place_order']);
