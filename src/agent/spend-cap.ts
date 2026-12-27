/**
 * What: Extracts a user-stated spending cap ("under ₹400", "400 tak") from a chat message.
 * Why: An explicit limit is a hard rule, not a preference. Genie keeps it in session state
 *      and passes it as max_total_inr so the SERVER rejects any edit, preview or order over it.
 * Called by: src/agent/loop.ts, tests/agent/spend-cap.test.ts.
 */

import { toRoman } from './hindi';

export type SpendCapUpdate = { kind: 'set'; maxTotalInr: number } | { kind: 'clear' } | { kind: 'none' };

// Each number is read as ONE complete token (commas and decimals included); its unit decides whether
// it can be money. Matching never shortens a number to dodge a unit ("120 minutes" is never "₹12").
const NUMBER = /(?<![\w.])(₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?![\d,]*\d)/gi;
const NON_MONEY_UNIT = /^\s*(?:min|mins|minutes?|hrs?|hours?|km|kms|kilometers?|m\b|people|persons?|pax|log|logon|logo|jan|plates?|items?|pieces?|pcs|portions?|servings?|guests?|diners?|friends|x\b|%|baje|am\b|pm\b)/i;
const CURRENCY_AFTER = /^\s*(?:rs\.?|rupees?|rupaye|inr|₹|\/-)/i;
const CUE_BEFORE = /(?:under|below|less than|lesser than|within|max(?:imum)?|upto|up to|not more than|no more than|at most|cap(?:ped)? at|limit(?: of| is| to)?|budget(?: of| is| to| hai| ka| sirf| bas| only| just| mera| total| max| around| se)*|spend(?:ing)?(?: up to| at most| max)?|(?:zyada|jyada) se (?:zyada|jyada))\s*(?:of\s*)?(?:a\s+)?(?:total\s+(?:of\s+)?)?$/i;
const CUE_AFTER = /^\s*(?:rs\.?|rupees?|rupaye|inr|₹|\/-)?\s*(?:max(?:imum)?|limit|budget|cap|tak|ke andar|ke under|se kam|(?:hi )?tak|se (?:zyada|jyada|upar)(?: ka| ki| ke)?(?: \w+){0,2} (?:nahi|nahin|mat|na))\b/i;

// "₹300 per person" is not a limit on the whole order.
const PER_HEAD = /^\s*(?:rs\.?|rupees?|rupaye|inr|₹|\/-)?\s*(?:per (?:person|head|plate|portion)|a head|each\b|har (?:ek|bande|aadmi)|prati)/i;
// "kam se kam 300" / "at least 300" is a minimum, not a limit.
const MINIMUM = /(?:kam se kam|at least|minimum|(?<!not |no )more than|over|above)\s*(?:₹|rs\.?|inr)?\s*$/i;

const CLEAR =
  /\b(?:no (?:budget|limit|price limit|spending limit)|any price|price doesn'?t matter|budget doesn'?t matter|remove (?:the |my )?(?:limit|cap|budget)|ignore (?:the |my )?(?:limit|budget)|limit hata do|budget ki chinta mat karo)\b/i;

export function parseSpendCap(message: string): SpendCapUpdate {
  const text = toRoman(message);
  if (CLEAR.test(text)) return { kind: 'clear' };
  for (const m of text.matchAll(NUMBER)) {
    const start = m.index!;
    const end = start + m[0].length;
    const after = text.slice(end, end + 48);
    if (NON_MONEY_UNIT.test(after)) continue; // a time, distance or count, never money
    const digits = m[2].replace(/,/g, '');
    const currency = Boolean(m[1]) || CURRENCY_AFTER.test(after);
    if (digits.length < 2 && !currency) continue;
    const before = text.slice(Math.max(0, start - 32), start).replace(/\s+$/, ' ');
    const cue = CUE_BEFORE.test(before.trimEnd() + ' ') || CUE_BEFORE.test(before.trimEnd()) || CUE_AFTER.test(after);
    if (!cue || PER_HEAD.test(after) || MINIMUM.test(before)) continue;
    // Prices are whole rupees, so "≤ ₹499.50" and "≤ ₹499" allow exactly the same carts (inclusive cap).
    const value = Math.floor(Number(digits));
    if (Number.isFinite(value) && value > 0) return { kind: 'set', maxTotalInr: value };
  }
  return { kind: 'none' };
}

/** Tools that accept max_total_inr; Genie always injects the active cap into them. */
export const CAP_AWARE_TOOLS = new Set(['add_to_cart', 'preview_order', 'place_order']);
