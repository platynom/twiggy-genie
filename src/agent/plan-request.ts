/**
 * What: Recognises explicit multi-person meal-planning requests in English and common Hinglish.
 * Why: "4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy" should open the deterministic
 *      planner, while "make it two", "two dosas", searches, tracking and "yes" must not.
 *      A group-size phrase (people / log / of us / feed N / group of N / for N diners) is required.
 * Called by: src/app/api/chat/route.ts, tests/agent/plan-request.test.ts.
 */
import { expandAllergen, isCatalogCheckable, isRecognizedAllergen } from '@/domain/allergens';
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
const COUNT = String.raw`(\d{1,4}|${NUM_WORD}|do|ek)`;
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

// ---------- allergy lists ----------

/** Words that end an allergy list: budget, time, counts, other diners, other preferences. */
const CLAUSE_END = /[.;!?\n]|\b(?:under|within|below|budget|max|upto|up to|tak|ke andar|for|in|by|at|deliver(?:ed|y)?|₹|rs\.?|inr|rupees?|minutes?|mins?|people|persons?|log|logon|jain|vegetarians?|veg|eggetarian|mild|spicy|one|ek|two|do|three|teen|four|char|please|pls|thanks|south|north|chinese|biryani|healthy|seafood|street|plan|dinner|lunch|meal)\b/i;
const LIST_SPLIT = /\s*(?:,|&|\/|\band\b|\bor\b|\bnor\b|\baur\b|\bya\b|\bplus\b|\bno\b|\bwithout\b)\s*/i;
const EDGE_WORDS = /^(?:a|an|the|any|all|also|has|have|having|with|severe|mild|is|are|someone|somebody|person|one|ek|ko|hai|se|kisi|their|his|her|my|our)\s+|\s+(?:allergy|allergies|allergic|intolerance|intolerant|hai|food|foods|items?|products?|please|pls)$/i;
/** "no …" phrases that are not food restrictions. */
const NOT_FOOD = /^(?:more|preference|preferences|restriction|restrictions|spice|spicy|rush|hurry|problem|problems|issue|issues|worries|worry|limit|budget|onions? or garlic preference|need|idea|clue|change)$/i;

function cleanItem(raw: string): string {
  let item = raw.trim();
  for (let i = 0; i < 4; i += 1) item = item.replace(EDGE_WORDS, '').trim();
  return item.replace(/\s+seeds?$/, '').trim();
}

/** Every allergen named in the message, through the canonical normaliser. Unknown names are reported. */
export function extractAllergies(text: string): { allergens: Set<string>; unrecognized: string[] } {
  const allergens = new Set<string>();
  const unrecognized: string[] = [];
  const add = (raw: string, explicit: boolean) => {
    const item = cleanItem(raw);
    if (!item || NOT_FOOD.test(item)) return;
    if (/^(?:meat|non[- ]?veg|chicken|mutton|fish|beef|pork)$/i.test(item)) return; // diet words, handled as diets
    const tokens = expandAllergen(item);
    if (tokens.length && tokens.every(isCatalogCheckable)) tokens.forEach((a) => allergens.add(a));
    else if (explicit || tokens.some(isRecognizedAllergen) || item.split(/\s+/).length <= 2) {
      // Cannot be checked against the catalog: enforce exact text (fail closed) and ask first.
      tokens.forEach((a) => allergens.add(a));
      if (!unrecognized.includes(item)) unrecognized.push(item);
    }
  };
  const listAfter = (from: number): string => {
    const rest = text.slice(from);
    const stop = rest.search(CLAUSE_END);
    return stop >= 0 ? rest.slice(0, stop) : rest;
  };

  // 1. Trigger first: "allergic to X, Y and Z", "no X or Y", "without X", "avoid X", "bina X aur Y".
  const forward = /\b(allergic to|allergy to|allergies?(?: to|:|\s-)?|intolerant to|no|without|avoid(?:ing)?|bina|exclude|excluding|free from)\s+/gi;
  for (const m of text.matchAll(forward)) {
    const trigger = m[1].toLowerCase();
    if (/^allerg/.test(trigger) && !/to|:|-/.test(trigger)) continue; // "allergy" alone is handled in 2.
    const explicit = /allerg|intolerant/.test(trigger);
    for (const part of listAfter(m.index! + m[0].length).split(LIST_SPLIT)) add(part, explicit);
  }
  // 2. Keyword last: "peanut allergy", "peanut and dairy allergies", "nuts se allergy".
  const backward = /\b(?:allergy|allergies|allergic|intolerance|intolerant)\b/gi;
  for (const m of text.matchAll(backward)) {
    if (/^\s*(?:to|:|-)/.test(text.slice(m.index! + m[0].length))) continue; // trigger-first form
    const before = text.slice(0, m.index!).replace(/\s+se\s*$/, ' ');
    const words = before.split(/(\s+|,)/).filter((w) => w.trim() && w !== ',');
    const taken: string[] = [];
    // Walk back over allergen names and list separators only.
    for (let i = words.length - 1; i >= 0; i -= 1) {
      const w = words[i].replace(/[,;]+$/, '').toLowerCase();
      if (/^(?:and|or|aur|ya|&|\/)$/.test(w)) { taken.unshift(w); continue; }
      const two = i > 0 ? `${words[i - 1].replace(/[,;]+$/, '').toLowerCase()} ${w}` : '';
      if (two && expandAllergen(two).every(isRecognizedAllergen) && !expandAllergen(w).every(isRecognizedAllergen)) { taken.unshift(two); i -= 1; continue; }
      if (expandAllergen(w).every(isRecognizedAllergen)) { taken.unshift(w); continue; }
      if (taken.length === 0 && !EDGE_WORDS.test(`${w} x`) && /^[a-z][a-z-]{1,20}$/.test(w)) { taken.unshift(w); } // e.g. "kiwi allergy"
      break;
    }
    for (const part of taken.join(' ').split(LIST_SPLIT)) add(part, true);
  }
  // 3. "nut-free", "gluten free", "dairy-free and soy-free".
  for (const m of text.matchAll(/\b([a-z]+(?: nuts?)?)[- ]free\b/gi)) {
    if (/^(?:hassle|stress|tension|cost|contact|delivery|tax|fee|cash|carefree|worry|sugar|fat|oil)$/i.test(m[1])) continue;
    add(m[1], true);
  }
  return { allergens, unrecognized };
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
  // Allergies: every item of every list ("allergic to peanuts and dairy", "no peanuts or dairy",
  // "peanut, soy & dairy allergies", "nut-free", "bina dairy aur gluten").
  const { allergens, unrecognized } = extractAllergies(text);
  if (allergens.size) extraDiners.push({ diet: 'nonveg', allergens: [...allergens].sort() });

  const cuisine = CUISINES.find((c) => text.includes(c)) ?? null;
  const maxSpice = /\b(mild|not spicy|less spicy|kam (?:teekha|spicy|mirch)|no spice)\b/.test(text) ? 1 : null;
  const eta = /\b(?:within|in|under)\s+(\d{2,3})\s*(?:min|mins|minutes)\b/.exec(text);

  return {
    portions, // the stated number, never clamped; the caller explains limits
    capInr: cap.kind === 'set' ? Math.round(cap.maxTotalInr) : null,
    extraDiners,
    cuisine,
    maxSpice,
    maxEtaMinutes: eta ? Number(eta[1]) : null,
    unrecognizedAllergens: unrecognized,
  };
}
