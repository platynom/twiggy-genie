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
  /** Cuisines the user said NOT to have ("no Chinese food"). The planner has no exclusion filter, so chat asks. */
  excludedCuisines: string[];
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
const RESTRICTION_AFTER = /^\s+(?:here\s+)?(?:can(?:not|'t|\s+not)|could(?:n't|\s+not)|is|isn't|has|have|doesn't|does\s+not|don't|do\s+not|must|should|won't|will\s+not|eats?|avoids?|needs?)\b/i;
const PLAN_WORDS = /\b(plan (?:a |the |my )?(?:meal|dinner|lunch|order)|meal plan|group (?:meal|order|dinner))\b/i;
// Messages that are clearly something else even if a number of people appears.
const NOT_PLAN = /\b(track|cancel|status|where is my order|order id)\b/i;

const DIET_WORDS: Array<[RegExp, Diet]> = [
  [/jain/i, 'jain'],
  [/(?:pure[- ]?)?veg(?:etarians?|gies?)?(?!\w)|shakahari/i, 'veg'],
  [/egg(?:etarians?|itarians?)/i, 'eggetarian'],
];
const VEGAN = /(?<!\b(?:not|no|non)[\s-](?:a\s|an\s)?)\bvegans?\b/i;
const CUISINES = ['south indian', 'north indian', 'chinese', 'biryani', 'street food', 'healthy', 'seafood', 'desserts'];

function toCount(raw: string): number | null {
  const n = /^\d+$/.test(raw) ? Number(raw) : NUM[raw.toLowerCase()];
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ---------- allergy lists ----------

/** Words that end an allergy list: budget, time, counts, other diners, other preferences. */
const CLAUSE_END = /[.;!?\n]|\b(?:under|within|below|budget|max|upto|up to|tak|ke andar|for|in|by|at|deliver(?:ed|y)?|₹|rs\.?|inr|rupees?|minutes?|mins?|people|persons?|log|logon|jain|(?<!non[- ]?)vegetarians?|(?<!non[- ]?)veg|eggetarian|mild|spicy|one|ek|two|do|three|teen|four|char|please|pls|thanks|south|north|chinese|biryani|healthy|street|plan|dinner|lunch|meal)\b/i;
const LIST_SPLIT = /\s*(?:,|&|\/|\band\b|\bor\b|\bnor\b|\baur\b|\bya\b|\bplus\b|\bno\b|\bwithout\b)\s*/i;
/** Meat exclusions the catalog CAN check through its veg / egg / non-veg marking. */
const MEAT_EXCLUSION: Record<string, Diet> = { meat: 'eggetarian', 'non veg': 'veg', 'non-veg': 'veg', nonveg: 'veg', 'non vegetarian': 'veg', 'non-vegetarian': 'veg' };
const EDGE_WORDS = /^(?:a|an|the|any|all|also|has|have|having|with|severe|mild|is|are|someone|somebody|person|one|ek|ko|hai|se|kisi|their|his|her|my|our)\s+|\s+(?:allergy|allergies|allergic|intolerance|intolerant|hai|food|foods|items?|products?|please|pls)$/i;
/** "no …" phrases that are not food restrictions. */
const NOT_FOOD = /^(?:more|preference|preferences|restriction|restrictions|spice|spicy|rush|hurry|problem|problems|issue|issues|worries|worry|limit|budget|onions? or garlic preference|need|idea|clue|change)$/i;

function cleanItem(raw: string): string {
  let item = raw.trim();
  for (let i = 0; i < 4; i += 1) item = item.replace(EDGE_WORDS, '').trim();
  return item.replace(/\s+seeds?$/, '').trim();
}

export interface ExtractedRestrictions {
  /** Canonical allergens to enforce, including names the catalog cannot check (enforced fail-closed). */
  allergens: Set<string>;
  /** Names the catalog cannot verify ("fish", "seafood", "kiwi"): chat asks before any plan. */
  unrecognized: string[];
  /** "no meat" / "no non-veg": enforced through the catalog's veg / egg / non-veg marking. */
  diets: Diet[];
  /** Character ranges that state restrictions; positive cuisine detection ignores them. */
  spans: Array<[number, number]>;
}

/**
 * Every restriction named in the message, through the canonical normaliser. Three phrasings:
 *   1. trigger first:  "allergic to X, Y and Z", "allergy: X", "no X or Y", "without X", "bina X aur Y", "except X"
 *   2. keyword last:   "X and Y allergies", "X se allergy", "lactose intolerant", "X nahi chahiye"
 *   3. "-free":        "dairy-free", "gluten free"
 * Nothing is dropped: a name the catalog cannot check is still enforced and reported so chat asks first.
 */
export function extractAllergies(text: string): ExtractedRestrictions {
  const allergens = new Set<string>();
  const unrecognized: string[] = [];
  const diets: Diet[] = [];
  const spans: Array<[number, number]> = [];
  // explicit: a firm statement, so even an unknown multi-word item is kept and asked about.
  // allergy: "allergic to meat" cannot be met by a diet marking; "cannot have meat" / "no meat" can.
  const add = (raw: string, explicit: boolean, allergy = explicit) => {
    const item = cleanItem(raw);
    if (!item || NOT_FOOD.test(item)) return;
    // "no meat" is checkable through diet markings; "allergic to meat" is an allergy we cannot verify.
    if (!allergy && MEAT_EXCLUSION[item]) { diets.push(MEAT_EXCLUSION[item]); return; }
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

  // 1. Trigger first. "allergy" / "allergies" need "to", ":" or "-" after them (spaces allowed).
  const forward = /\b(allergic\s+to|allerg(?:y|ies)\s*(?:to\b|:|-)|intolerant\s+to|can(?:not|'t|\s+not)\s+(?:have|eat|take|tolerate)|(?:does|do)(?:n't|\s+not)\s+eat|must\s+(?:not\s+(?:have|eat)|avoid)|no|without|avoid(?:ing)?|bina|exclude|excluding|free\s+from|(?:anything\s+)?(?:except|but)(?=\s+(?:no\s+)?[a-z]))(?:(?<=[:-])|\b)\s*/gi;
  for (const m of text.matchAll(forward)) {
    const trigger = m[1].toLowerCase();
    if (/^but$/.test(trigger) && !/anything/.test(text.slice(Math.max(0, m.index! - 20), m.index!))) continue; // only "anything but X"
    const allergy = /allerg|intolerant/.test(trigger);
    const explicit = allergy || /can|eat|must/.test(trigger);
    const start = m.index! + m[0].length;
    const list = listAfter(start);
    if (!list.trim()) continue; // "no Chinese food": not a food list; cuisine exclusions are read separately
    spans.push([m.index!, start + list.length]);
    for (const part of list.split(LIST_SPLIT)) add(part, explicit, allergy);
  }
  // 2. Keyword last. Allergy words accept one unknown name ("kiwi allergy"); "nahi / mat" accept known foods only.
  const backward = /\b(allergy|allergies|allergic|intolerance|intolerant|nahi|nahin|mat)\b/gi;
  for (const m of text.matchAll(backward)) {
    if (/^\s*(?:to\b|:|-)/.test(text.slice(m.index! + m[0].length))) continue; // trigger-first form, handled in 1
    const exclusionOnly = /^(?:nahi|nahin|mat)$/i.test(m[1]);
    const before = text.slice(0, m.index!).replace(/\s+se\s*$/, ' ');
    const words = before.split(/(\s+|,)/).filter((w) => w.trim() && w !== ',');
    const taken: string[] = [];
    const known = (w: string) => expandAllergen(w).every(isRecognizedAllergen) || (exclusionOnly && !!MEAT_EXCLUSION[w]);
    // Walk back over allergen names and list separators only.
    for (let i = words.length - 1; i >= 0; i -= 1) {
      const w = words[i].replace(/[,;]+$/, '').toLowerCase();
      if (/^(?:and|or|aur|ya|&|\/)$/.test(w)) { taken.unshift(w); continue; }
      const two = i > 0 ? `${words[i - 1].replace(/[,;]+$/, '').toLowerCase()} ${w}` : '';
      if (two && known(two)) { taken.unshift(two); i -= 1; continue; } // "tree nuts" before "nuts"
      if (known(w)) { taken.unshift(w); continue; }
      if (!exclusionOnly && taken.length === 0 && !EDGE_WORDS.test(`${w} x`) && /^[a-z][a-z-]{1,20}$/.test(w)) { taken.unshift(w); } // e.g. "kiwi allergy"
      break;
    }
    while (taken.length && /^(?:and|or|aur|ya|&|\/)$/.test(taken[0])) taken.shift();
    if (!taken.length) continue;
    const phrase = taken.join(' ');
    const at = before.lastIndexOf(taken[0]);
    spans.push([at >= 0 ? at : m.index!, m.index! + m[0].length]);
    for (const part of phrase.split(LIST_SPLIT)) add(part, !exclusionOnly);
  }
  // 3. "nut-free", "gluten free", "dairy-free and soy-free".
  for (const m of text.matchAll(/\b([a-z]+(?: nuts?)?)[- ]free\b/gi)) {
    if (/^(?:hassle|stress|tension|cost|contact|delivery|tax|fee|cash|carefree|worry|sugar|fat|oil)$/i.test(m[1])) continue;
    spans.push([m.index!, m.index! + m[0].length]);
    add(m[1], true);
  }
  return { allergens, unrecognized, diets, spans };
}

/**
 * The cuisine the user asked FOR. Restriction phrases are blanked first, so "no seafood" or
 * "allergic to seafood" never becomes a seafood request; "no Chinese food" is reported as excluded.
 */
function cuisinePreference(text: string, spans: Array<[number, number]>): { cuisine: string | null; excluded: string[] } {
  const chars = text.split('');
  for (const [a, b] of spans) for (let i = a; i < b && i < chars.length; i += 1) chars[i] = ' ';
  let rest = chars.join('');
  const excluded: string[] = [];
  for (const c of CUISINES) {
    const neg = new RegExp(String.raw`\b(?:no|not|without|avoid(?:ing)?|bina|except|anything\s+(?:except|but))\s+(?:any\s+)?${c}\b|\b${c}(?:\s+(?:food|khana))?\s+(?:nahi|nahin|mat)\b`, 'gi');
    if (neg.test(rest)) { excluded.push(c); rest = rest.replace(neg, ' '); }
  }
  return { cuisine: CUISINES.find((c) => new RegExp(String.raw`\b${c}\b`).test(rest)) ?? null, excluded };
}

export function looksLikePlanRequest(message: string): boolean {
  if (NOT_PLAN.test(message)) return false;
  // "aur agar 3 log ho toh?" after a price is a follow-up question for Genie, not a new plan.
  if (/^\s*(?:aur\s+|and\s+|accha\s+|achha\s+)?(?:agar|if)\b/i.test(message) && !PLAN_WORDS.test(message)) return false;
  return PLAN_WORDS.test(message) || GROUP_PATTERNS.some((p) => p.test(message));
}

export function parsePlanRequest(message: string): ParsedPlanRequest | null {
  if (!looksLikePlanRequest(message)) return null;
  const text = message.toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'");
  let portions: number | null = null;
  // "One person cannot have dairy" describes a diner's restriction, not the group size: a count that is
  // followed by a restriction verb is skipped, so "dinner for four ... one person cannot have dairy" is 4.
  search: for (const p of GROUP_PATTERNS) {
    for (const m of text.matchAll(new RegExp(p.source, 'gi'))) {
      if (RESTRICTION_AFTER.test(text.slice(m.index! + m[0].length, m.index! + m[0].length + 24))) continue;
      portions = toCount(m[1]);
      break search;
    }
  }
  const cap = parseSpendCap(message);

  const extraDiners: ParsedPlanRequest['extraDiners'] = [];
  // "non-veg" never adds a restriction; remove it before looking for diet words.
  // "not vegetarian" is not a vegetarian diner either.
  const dietText = text.replace(/\bnon[- ]?(?:veg(?:etarian)?|vegetarian)\b/g, ' ').replace(/\bnot\s+(?:a\s+)?(?:pure[- ]?)?veg(?:etarian)?s?\b/g, ' ');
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
  const { allergens, unrecognized, diets, spans } = extractAllergies(text);
  // Vegan cannot be established from the catalog (veg / egg / non-veg plus seven allergen labels):
  // keep it as an enforced, unverifiable restriction on a vegetarian diner, so chat asks first.
  if (VEGAN.test(text)) {
    extraDiners.push({ diet: 'veg', allergens: ['vegan'] });
    if (!unrecognized.includes('vegan')) unrecognized.push('vegan');
  }
  if (allergens.size) extraDiners.push({ diet: 'nonveg', allergens: [...allergens].sort() });
  for (const diet of diets) extraDiners.push({ diet, allergens: [] });

  const { cuisine, excluded } = cuisinePreference(text, spans);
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
    excludedCuisines: excluded,
  };
}
