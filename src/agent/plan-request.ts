/**
 * What: Recognises explicit multi-person meal-planning requests in English and common Hinglish.
 * Why: "4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy" should open the deterministic
 *      planner, while "make it two", "two dosas", searches, tracking and "yes" must not.
 *      A group-size phrase (people / log / of us / feed N / group of N / for N diners) is required.
 * Called by: src/app/api/chat/route.ts, tests/agent/plan-request.test.ts.
 */
import { expandAllergen, isRecognizedAllergen } from '@/domain/allergens';
import type { Diet } from '@/domain/cart-constraints';
import { parseSpendCap } from './spend-cap';

export interface ParsedPlanRequest {
  portions: number | null;
  capInr: number | null;
  /** One entry per restricted diner mentioned ("ek Jain", "one has a peanut allergy"). */
  extraDiners: Array<{ diet: Diet; allergens: string[] }>;
  cuisine: string | null;
  maxSpice: number | null;
  maxEtaMinutes: number | null;
  /** Allergy words we could not map to a known allergen; the UI asks about them. */
  unrecognizedAllergens: string[];
}

const NUM: Record<string, number> = {
  one: 1, ek: 1, a: 1, an: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5,
  six: 6, chhe: 6, che: 6, seven: 7, saat: 7, eight: 8, aath: 8, nine: 9, nau: 9, ten: 10, das: 10,
};
const NUM_WORD = Object.keys(NUM).filter((k) => !['a', 'an', 'do', 'ek'].includes(k)).join('|');
const COUNT = String.raw`(\d{1,2}|${NUM_WORD}|do|ek)`;
const PEOPLE = String.raw`(?:people|persons?|pax|guests?|diners?|friends|adults|of us|log|logo|logon|logoon|logoan|jan|jano|janon|bande|bando|bandon)`;
const GROUP_PATTERNS = [
  new RegExp(String.raw`\b${COUNT}\s+${PEOPLE}\b`, 'i'),
  new RegExp(String.raw`\bfeed\s+${COUNT}\b`, 'i'),
  new RegExp(String.raw`\bgroup of\s+${COUNT}\b`, 'i'),
  new RegExp(String.raw`\b(?:meal|dinner|lunch|food|khana)\s+for\s+${COUNT}\b`, 'i'),
  new RegExp(String.raw`\bfor\s+${COUNT}\s+(?:of us|people|persons|diners|guests)\b`, 'i'),
];
const PLAN_WORDS = /\b(plan (?:a |the |my )?(?:meal|dinner|lunch|order)|meal plan|group (?:meal|order|dinner))\b/i;
// Messages that are clearly something else even if a number of people appears.
const NOT_PLAN = /\b(track|cancel|status|where is my order|order id)\b/i;

const DIET_WORDS: Array<[RegExp, Diet]> = [
  [/jain/i, 'jain'],
  [/(?:pure[- ]?)?veg(?:etarians?|gies?)?(?!\w)|shakahari/i, 'veg'],
  [/egg(?:etarians?|itarians?)/i, 'eggetarian'],
];
const CUISINES = ['south indian', 'north indian', 'chinese', 'biryani', 'street food', 'healthy', 'seafood', 'desserts'];

function toCount(raw: string): number | null {
  const n = /^\d+$/.test(raw) ? Number(raw) : NUM[raw.toLowerCase()];
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function looksLikePlanRequest(message: string): boolean {
  if (NOT_PLAN.test(message)) return false;
  return PLAN_WORDS.test(message) || GROUP_PATTERNS.some((p) => p.test(message));
}

export function parsePlanRequest(message: string): ParsedPlanRequest | null {
  if (!looksLikePlanRequest(message)) return null;
  const text = message.toLowerCase();
  let portions: number | null = null;
  for (const p of GROUP_PATTERNS) {
    const m = p.exec(text);
    if (m) { portions = toCount(m[1]); break; }
  }
  const cap = parseSpendCap(message);

  const extraDiners: ParsedPlanRequest['extraDiners'] = [];
  // "non-veg" never adds a restriction; remove it before looking for diet words.
  const dietText = text.replace(/\bnon[- ]?(?:veg(?:etarian)?|vegetarian)\b/g, ' ');
  for (const [re, diet] of DIET_WORDS) {
    // "ek Jain", "two vegetarians", "one is jain": that many diners with this diet.
    const counted = new RegExp(String.raw`\b${COUNT}\s+(?:(?:is|are|of them (?:is|are))\s+)?(?:${re.source})`, 'gi');
    let found = false;
    for (const m of dietText.matchAll(counted)) {
      const n = Math.min(toCount(m[1]) ?? 1, 20);
      for (let i = 0; i < n; i += 1) extraDiners.push({ diet, allergens: [] });
      found = true;
    }
    // A bare mention ("all veg", "jain food") is one diner; under the shared-meal policy
    // one restricted diner already restricts every dish, so this is the safe reading.
    if (!found && new RegExp(String.raw`\b(?:${re.source})`, 'i').test(dietText)) extraDiners.push({ diet, allergens: [] });
  }
  // Allergies: "peanut allergy", "allergic to dairy", "no gluten", "without shellfish".
  const allergens = new Set<string>();
  const unrecognized: string[] = [];
  const allergyRe = /\b(?:allergic to|allergy to|no|without|avoid|bina)\s+([a-z][a-z -]{1,20}?)(?=[,.;!]|\s+(?:and|aur|or|please|pls)\b|$)|\b([a-z][a-z-]{2,15}(?: nuts?)?)\s+(?:allergy|allergies|intolerance|se allergy)\b/gi;
  for (const m of text.matchAll(allergyRe)) {
    const word = (m[1] ?? m[2] ?? '').trim();
    if (!word) continue;
    const tokens = expandAllergen(word);
    const explicitAllergy = Boolean(m[2]) || /allergic|allergy/.test(m[0]);
    if (tokens.length && tokens.every(isRecognizedAllergen)) tokens.forEach((a) => allergens.add(a));
    else if (explicitAllergy) {
      // Unknown words from an explicit allergy phrase are still enforced (exact match, fail closed)
      // and reported so the user can correct them.
      tokens.forEach((a) => allergens.add(a));
      unrecognized.push(word);
    }
  }
  if (allergens.size) extraDiners.push({ diet: 'nonveg', allergens: [...allergens].sort() });

  const cuisine = CUISINES.find((c) => text.includes(c)) ?? null;
  const maxSpice = /\b(mild|not spicy|less spicy|kam (?:teekha|spicy|mirch)|no spice)\b/.test(text) ? 1 : null;
  const eta = /\b(?:within|in|under)\s+(\d{2,3})\s*(?:min|mins|minutes)\b/.exec(text);

  return {
    portions: portions !== null ? Math.min(portions, 50) : null,
    capInr: cap.kind === 'set' ? Math.round(cap.maxTotalInr) : null,
    extraDiners,
    cuisine,
    maxSpice,
    maxEtaMinutes: eta ? Number(eta[1]) : null,
    unrecognizedAllergens: unrecognized,
  };
}
