/**
 * What: Writes the reply when a live-model turn ends without finding the dish, cuisine or restaurant
 *       the user tried to order, and picks at most one verified alternative to offer.
 * Why: The model's own end-of-search text named dishes no tool had returned. Here every dish, price
 *      and restaurant comes from a tool result, and eligibility is the server's verdict.
 * Limits: at most two extra searches plus one view_cart, all read-only and traced by the caller.
 *         Returns null (the model's reply stands) for browsing, edits, and any request it did match.
 * Called by: src/agent/loop.ts, tests/agent/unavailable-order.test.ts.
 */
import { expandAllergen, isCatalogCheckable, isRecognizedAllergen } from '@/domain/allergens';
import { say, toRoman, type ReplyLanguage } from './hindi';
import { extractMaxEta, extractQuantity, extractSpice } from './mock-parsers';
import {
  CORRECTION, describeOffer, findObservedDish, foodWords, hasFoodWord, profileConflicts, requestedTargetTokens, type ObservedDish,
} from './request-guards';
import type { AgentSessionState, ToolTraceEntry, UserProfileSummary } from './types';

export interface UnavailableOrderInput {
  message: string;
  profile: UserProfileSummary;
  spendCapInr?: number | null;
  /** Live array: `read` appends its own entry. */
  traces: ToolTraceEntry[];
  /** Allergies the user stated earlier in this conversation. */
  avoid?: string[];
  language?: ReplyLanguage;
  /** False when the user already answered this task's one clarifying question. */
  canAsk: boolean;
  /** Runs a read-only tool through the traced MCP client; null when no step is left. */
  read: (tool: 'search_restaurants' | 'view_cart', args: Record<string, unknown>) => Promise<{ isError: boolean; data: unknown } | null>;
}

export interface UnavailableOrderReply {
  reply: string;
  asks: boolean;
  pendingAlternative?: AgentSessionState['pendingAlternative'];
}

interface Row {
  id?: string; tags?: string[]; category?: string; rating?: number; eta_minutes?: number;
  spice_level?: number; veg_type?: string; is_jain?: boolean;
}
interface Venue { is_open?: boolean; id?: string; name?: string; city?: string; cuisines?: string[]; sample_dishes?: Row[] }
interface Entry { dish: ObservedDish; row: Row; venue: Venue; words: string[]; cuisine: string[] }

const BROWSING = /^\s*(?:(?:please|can you|could you)\s+)?(?:show|browse|list|tell|explain|describe|compare|search|recommend|suggest|what|what['’]?s|which|who|how|why|when|where|is|are|does|do you|any|plan)\b/i;
const EDITING = /\b(?:swap|replace|switch|change|remove|cancel|track|status|usual|repeat|reorder|again|instead|cart|menu|preview|checkout)\b/i;
const EDITING_HINDI = /\b(?:hata|hatao|badal|wapas|bill|dikha|dikhao|kitna|kitne|kya hua)\b/i;
// Requirements the tools cannot confirm for a single dish: no alternative is offered.
const UNCHECKED = /\b(?:tomorrow|later|rated|rating|stars?)\b/i;
const TIME = /\b(?:min(?:ute)?s?|hours?|hrs?)\b/i;
// Vocabulary words that come from restaurant names and do not describe food.
const VENUE_WORDS = new Set(['house', 'corner', 'point', 'hub', 'express', 'junction', 'kitchen', 'cafe', 'darbar', 'royal', 'urban',
  'spice', 'large', 'regular', 'special', 'combo', 'desi', 'sweet', 'green']);

const RESTRICTION = /\b(?:allergic\s+to|without|no|avoid(?:ing)?|except|not)\b[^,.;!?\n]*?(?=[,.;!?\n]|\s(?:but|under|below|within|for|from|please|i|in)\b|$)|\b[\p{L}_]+[-\s](?:free|allerg(?:y|ies))\b|\b(?:vegan|eggless)\b/giu;

// Roman Hindi allergen names. "ande se allergy" and "bina doodh ke" are put in the English word order
// the restriction rule below already reads.
const HINDI_ALLERGENS: Record<string, string> = { anda: 'egg', ande: 'egg', andey: 'egg', doodh: 'milk', dudh: 'milk', moongfali: 'peanut', mungfali: 'peanut', moongphali: 'peanut', moongfalli: 'peanut',
  mungphali: 'peanut', soya: 'soy', gehu: 'wheat', gehun: 'wheat', jhinga: 'prawn', jheenga: 'prawn', til: 'sesame', kaju: 'cashew', badam: 'almond' };
const ALLERGEN_PHRASE = String.raw`((?:[\p{L}_]+\s+(?:aur|and|ya|or)\s+)*(?:tree\s+)?[\p{L}_]+)`;
function readable(message: string): string {
  return toRoman(message)
    .replace(new RegExp(String.raw`\b${ALLERGEN_PHRASE}\s+se\s+(?:(?:bahut|severe|bhi|mujhe|hi)\s+)*allerg(?:y|ic|ies)\b(?:\s+(?:hai|hoon|hu|h))?`, 'giu'), (_, names: string) => `allergic to ${names}, `)
    .replace(/\bbina\s+([\p{L}_]+)(?:\s+(?:ke|ka|ki|wala|wali))?/giu, 'without $1 ')
    .replace(/(allergic to |without )([^,.;!?\n]+)/giu, (_, lead: string, names: string) => lead + names.replace(/[\p{L}_]+/gu, (w) => HINDI_ALLERGENS[w.toLowerCase()] ?? (/^(?:aur|ya)$/i.test(w) ? 'and' : w)));
}

const ALLERGY_CLAIM = /\b(?:allergic\s+to\b[^,.;!?\n]*|(?:[\p{L}_]+\s+(?:and|aur|&)\s+)?[\p{L}_]+(?:\s+nut)?\s+allerg(?:y|ies)\b|allerg(?:y|ies)\s+(?:to|of|hai)\b[^,.;!?\n]*)/giu;
const NOT_ALLERGIC = /\b(?:not|no longer|isn'?t|aren'?t|never)\s+(?:really\s+|actually\s+)?allergic\s+to\s+([^,.;!?\n]+)|\bno\s+([\p{L}_]+)\s+allergy\b|\b([\p{L}_]+)\s+se\s+(?:koi\s+)?allergy\s+nahi/giu;

/**
 * Allergies the message states as a fact about someone ("I'm allergic to eggs", "ande se allergy hai"),
 * not one-off wishes ("no peanuts"). They are remembered for the conversation; `cleared` undoes them.
 */
export function allergyStatement(message: string): { stated: string[]; unverifiable: string[]; cleared: string[] } {
  const roman = toRoman(message);
  const cleared = new Set<string>();
  for (const m of roman.matchAll(NOT_ALLERGIC)) for (const w of (m[1] ?? m[2] ?? m[3]).split(/\s+|,/)) if (w) expandAllergen(HINDI_ALLERGENS[w.toLowerCase()] ?? w).forEach((a) => cleared.add(a));
  const stated = new Set<string>(); const unverifiable = new Set<string>();
  for (const m of readable(roman.replace(NOT_ALLERGIC, ' ')).matchAll(ALLERGY_CLAIM)) {
    const names = m[0].replace(/\ballergic\s+to\b|\ballerg(?:y|ies)\b|\b(?:to|of|hai|any|the|my|severe|mild|very|a|an|bahut|bhi|i|have|has|please|hoon|jain|veg|diet)\b/gi, ' ');
    for (const part of names.split(/\band\b|\bor\b|&|\//)) {
      const name = part.trim();
      if (!name || /^(?:no|not|ignore|your|her|his|this|that|with|saved|peanut-free|bhool)$/i.test(name)) continue;
      for (const a of expandAllergen(name)) (isCatalogCheckable(a) ? stated : isRecognizedAllergen(a) ? unverifiable : new Set<string>()).add(a);
    }
  }
  return { stated: [...stated].filter((a) => !cleared.has(a)), unverifiable: [...unverifiable], cleared: [...cleared] };
}

/** Splits "no X" / "allergic to X" / "X free" from what the user wants. Unknown restrictions are `unclear`. */
function splitRestrictions(message: string) {
  const avoid = new Set<string>();
  let unclear = false;
  const wanted = readable(message).replace(RESTRICTION, (clause) => {
    const named = clause.toLowerCase()
      .replace(/^(?:allergic\s+to|without|no|avoiding|avoid|except|not)\b/, '')
      .replace(/[-\s](?:free|allergy|allergies)$/, '');
    for (const part of named.split(/\band\b|\bor\b|&|\//)) {
      const name = part.replace(/\b(?:any|the|my|an?)\b/g, ' ').trim();
      if (!name || /^allerg/.test(name)) continue;
      for (const allergen of expandAllergen(name)) {
        if (isCatalogCheckable(allergen)) avoid.add(allergen);
        else unclear = true;
      }
    }
    return ', ';
  });
  return { wanted, avoid: [...avoid], unclear };
}

/** Catalog allergens this message itself rules out: "no peanuts", "allergic to soy", "dairy-free". */
export const statedAllergens = (message: string): string[] => splitRestrictions(message).avoid;
/** The message without its "no X" / "without X" / "not X" / "X free" clauses. */
export const withoutRestrictions = (message: string): string => splitRestrictions(message).wanted;

const NUMBERED_PLACE = /\b[Ff]rom\s+((?:(?!(?:under|below|within|for|in|with|max|less|than|at|and)\b)[\p{L}'’&-]+\s+){1,4}\d{1,4})\b(?!\s*(?:min|hour|rs|rupee|people|am\b|pm\b))/u;
const CAPITALISED_PLACE = /\b[Ff]rom\s+((?:\p{Lu}[\p{L}'’&-]*\s+)+\p{Lu}[\p{L}'’&-]*)(?![\p{L}'’&-]|\s+(?:restaurants?|places?|joints?|cuisine|food)\b)/u;

// Every catalog restaurant is "<Name> <kind> <number>", so it is recognisable anywhere in a sentence and in
// any language: "Urban Point 115 wala chilli paneer".
const CATALOG_PLACE = /(?<![A-Za-z\d])([A-Za-z]+\s+(?:Cafe|Co|Corner|Darbar|Express|House|Hub|Junction|Kitchen|Point)\s+\d{1,4})(?!\d)/i;
// "Cafe Moonbeam se", "from Cafe Moonbeam only": a capitalised name with a Hindi "from".
const HINDI_FROM_PLACE = /((?:\p{Lu}[\p{L}'’&-]*\s+)+\p{Lu}[\p{L}'’&-]*)\s+(?:se|से)(?:\s+(?:hi|ही))?(?=[\s,.]|$)/u;
// The same with the restaurant written in Devanagari: "सिर्फ़ कैफ़े मूनबीम से".
const DEVANAGARI_PLACE = /((?:कैफ़े|कैफे|होटल|ढाबा|रेस्टोरेंट|रेस्तराँ)\s+[\u0900-\u097F]+)\s+से(?=[\s,।]|$)/u;
const POSSESSIVE_PLACE = /\b(\p{L}{4,}['’]s)\s+(\p{L}+)/u;
const NOT_A_PLACE = /^(?:today|tonight|tomorrow|what|that|there|here|where|chef|everyone|mother|father|brother|sister|wife|husband|friend|children|kids|valentine|genie)['’]s$/i;

/** The restaurant named after "from" ("Spice House 7", "Andhra Bhavan") or before a dish ("Meghana's biryani"). */
export function requestedRestaurant(message: string, city: string): string | null {
  const owner = POSSESSIVE_PLACE.exec(message);
  const possessive = owner && !NOT_A_PLACE.test(owner[1]) && requestedTargetTokens(owner[2]).length ? owner : null;
  const name = (NUMBERED_PLACE.exec(message) ?? CATALOG_PLACE.exec(message.replace(/^\s*(?:add|order|get|show|give|put)\s+/i, '')) ?? CAPITALISED_PLACE.exec(message) ?? HINDI_FROM_PLACE.exec(message) ?? DEVANAGARI_PLACE.exec(message.normalize('NFC')) ?? possessive)?.[1];
  return name && !name.toLowerCase().includes(city.toLowerCase()) ? name : null;
}

export const isPlace = (name: string | undefined, requested: string) =>
  `${foodWords(name ?? '').join(' ')} `.startsWith(`${foodWords(requested).join(' ')} `);

/**
 * The portion count when the message states exactly one ("8 Urban Point 115 wala chilli paneer krdo" -> 8).
 * Restaurant numbers, prices, times and verb endings ("daal do") are not counts. Null when unclear.
 */
export function statedPortions(message: string, city: string): number | null {
  const place = requestedRestaurant(message, city);
  // "teen idli… arre nahi, do hi chahiye": the number after the correction is the one that counts.
  const corrected = toRoman(place ? message.replace(place, ' ') : message).split(CORRECTION).at(-1)!;
  const text = corrected.toLowerCase()
    .replace(/(?:₹|\b(?:rs\.?|inr|under|below|within|max(?:imum)?|budget(?: of)?|total|kul))\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*/g, ' ')
    .replace(/\b\d[\d,]*\s*(?:₹|rs|rupees?|rupaye|inr|tak|ke andar|se (?:kam|zyada)|min|hour|hr)/g, ' ');
  const found = [...text.matchAll(/(?<!\b(?:kar|daal|dal|de|jod|dikha|bata|hata|rehne|rakh|mangwa|mang|dila|laga|bhej|nikaal)\s)(?<![\p{L}\d])(\d{1,2}|ek|do|teen|char|chaar|paanch|chhe|saat|aath|nau|das|bees|one|two|three|four|five|six|seven|eight|nine|ten)(?![\p{L}\d])(?!\s+(?:kar|krdo|people|log))/gu)]
    .filter((m) => !(m[1] === 'do' && /\badd\s$/.test(text.slice(0, m.index)))) // "add do" (जोड़ दो) is a verb
    .map((m) => HINDI_COUNTS[m[1]] ?? COUNTS[m[1]] ?? Number(m[1]));
  return found.length === 1 && found[0] >= 1 && found[0] <= 50 ? found[0] : null;
}
const HINDI_COUNTS: Record<string, number> = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20 };

const COUNTS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** Portions asked for; 1 when none is stated, null when a stated number cannot be read safely. */
function requestedQuantity(text: string): number | null {
  const known = extractQuantity(text);
  if (known) return known;
  const rest = text.toLowerCase()
    .replace(/(?:₹|\b(?:rs\.?|inr|under|below|within|less than|up ?to|max(?:imum)?|budget(?: of)?|in))\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*/g, ' ')
    .replace(/\b\d[\d,]*\s*(?:₹|rs|rupees?|inr|tak|ke andar|min|hour|hr)/g, ' ');
  const stated = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|dozen|couple|few|several)\b/.exec(rest)?.[1];
  if (!stated) return 1;
  const n = COUNTS[stated] ?? Number(stated);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
}

const venuesOf = (t: ToolTraceEntry): Array<{ venue: Venue; rows: Row[] }> => {
  if (t.isError || !t.result || typeof t.result !== 'object') return [];
  const d = t.result as { restaurants?: Venue[]; restaurant?: Venue; dishes?: Row[] };
  if (t.tool === 'search_restaurants') return (d.restaurants ?? []).map((venue) => ({ venue, rows: venue.sample_dishes ?? [] }));
  return t.tool === 'get_menu' && d.restaurant ? [{ venue: d.restaurant, rows: d.dishes ?? [] }] : [];
};

/** Every dish the tools returned this turn. A server refusal is never overridden by another result. */
function observedEntries(traces: ToolTraceEntry[], conflictWords: Set<string>): Entry[] {
  const byId = new Map<string, Entry>();
  for (const t of traces) {
    for (const { venue, rows } of venuesOf(t)) {
      const cuisine = foodWords((venue.cuisines ?? []).join(' '));
      const venueWords = [...foodWords(venue.name ?? ''), ...cuisine];
      // Samples omit tags, so a searched word the restaurant's name and cuisines lack was matched on the dish.
      const matched = t.tool === 'search_restaurants'
        ? foodWords(String(t.args.query ?? '')).filter((w) => !conflictWords.has(w) && !hasFoodWord(venueWords, w)) : [];
      for (const row of rows) {
        const dish = row.id ? findObservedDish([{ tool: t.tool, isError: false, data: t.result }], row.id) : null;
        if (!dish) continue;
        const previous = byId.get(dish.id);
        const words = [...foodWords(`${dish.name} ${(row.tags ?? []).join(' ')} ${row.category ?? ''}`), ...matched, ...(previous?.words ?? [])];
        byId.set(dish.id, previous && !previous.dish.eligible ? { ...previous, words } : { dish, row, venue, words, cuisine });
      }
    }
  }
  return [...byId.values()];
}

/** The restaurant's name never counts. A cuisine can stand in for a describing word, not the dish itself. */
function covers(e: Entry, targets: string[]): boolean {
  if (targets.every((t) => hasFoodWord(e.cuisine, t))) return true;
  return targets.every((t, i) => hasFoodWord(e.words, t) || (i < targets.length - 1 && hasFoodWord(e.cuisine, t)));
}

export async function resolveUnavailableOrder(input: UnavailableOrderInput): Promise<UnavailableOrderReply | null> {
  const { message, profile, traces, read } = input;
  const searches = traces.filter((t) => t.tool === 'search_restaurants' && !t.isError);
  if (!searches.length || traces.some((t) => t.tool !== 'search_restaurants' && t.tool !== 'get_menu')) return null;
  if (BROWSING.test(message) || EDITING.test(message) || EDITING_HINDI.test(toRoman(message))) return null;

  const place = requestedRestaurant(message, profile.city);
  const text = place ? message.replace(place, ' ') : message;
  const { wanted: wantedText, avoid: statedNow, unclear } = splitRestrictions(text);
  const avoid = [...new Set([...statedNow, ...(input.avoid ?? [])])];
  const lang = input.language;
  const targets = requestedTargetTokens(wantedText).filter((t) => !VENUE_WORDS.has(t));
  if (!targets.length && !place) return null;

  const conflicts = profileConflicts(targets, profile);
  const conflictWords = new Set(conflicts.map((c) => c.word));
  const wanted = targets.filter((t) => !conflictWords.has(t));
  const head = wanted.at(-1);

  const inCity = (e: Entry) => e.venue.city?.trim().toLowerCase() === profile.city.trim().toLowerCase();
  const excluded = new Set([...profile.allergens, ...avoid]);
  const avoided = (e: Entry) => e.dish.allergens !== null && !e.dish.allergens.some(a => excluded.has(a));
  const isRequested = (e: Entry) => (!place || isPlace(e.venue.name, place)) && covers(e, targets);

  let entries = observedEntries(traces, conflictWords);
  if (!conflicts.length && entries.some(e => e.dish.eligible && avoided(e) && inCity(e) && isRequested(e))) return null;

  const quantity = requestedQuantity(text);
  const cap = input.spendCapInr ?? null;
  const maxEta = extractMaxEta(message);
  const spice = extractSpice(wantedText);
  const vegOnly = /\b(?:veg|vegetarian|veggie|jain)\b/i.test(wantedText.replace(/non[-\s]?veg\w*/gi, ' '));
  const jain = /\bjain\b/i.test(wantedText);
  // An alternative needs a readable request and, for a dish request, a word it can be relevant to.
  const canOffer = quantity !== null && !unclear && !UNCHECKED.test(message) &&
    !(maxEta === undefined && TIME.test(message)) && (targets.length === 0 || head !== undefined);

  const spiceOk = (level: number | undefined) => !spice || (level !== undefined &&
    (spice === 'mild' ? level <= 1 : spice === 'medium' ? level === 2 : level >= (spice === 'spicy' ? 3 : 4)));
  const cost = (e: Entry) => (e.dish.price_inr ?? 0) * (quantity ?? 1);
  // If a broad search for the main dish has already failed, keep a
  // requested ingredient instead of issuing the same empty search again.
  const ingredient = !place && !conflicts.length && wanted.length > 1 && searches.some(t =>
    String(t.args.query ?? '').trim().toLowerCase() === head || String(t.args.cuisine ?? '').trim().toLowerCase() === head)
    ? wanted.find(w => w !== head && /^(?:chicken|paneer|mushroom|fish|tofu|mutton|potato|prawn|lentil)$/.test(w))
    : undefined;
  const score = (e: Entry) => wanted.reduce((sum, t) =>
    sum + (hasFoodWord(e.words, t) ? (t === head ? 3 : 2) : hasFoodWord(e.cuisine, t) ? 1 : 0), 0);
  const rankCandidates = (anyDish = false) => {
    return entries.filter((e) => e.dish.eligible && e.dish.price_inr !== null && Boolean(e.venue.id) && avoided(e) &&
      e.venue.is_open === true && inCity(e) && e.dish.price_inr > 0 &&
      (cap === null || cost(e) <= cap) &&
      (maxEta === undefined || (e.row.eta_minutes !== undefined && e.row.eta_minutes <= maxEta)) &&
      (anyDish || spiceOk(e.row.spice_level)) && (!vegOnly || e.row.veg_type === 'veg') && (!jain || e.row.is_jain === true) &&
      (anyDish || !head || hasFoodWord(e.words, head) || hasFoodWord(e.cuisine, head) || (ingredient && hasFoodWord(e.words, ingredient))))
      .sort((a, b) => Number(isRequested(b)) - Number(isRequested(a)) || score(b) - score(a) ||
        Number(cost(b) <= profile.defaultBudget) - Number(cost(a) <= profile.defaultBudget) ||
        (b.row.rating ?? 0) - (a.row.rating ?? 0) || cost(a) - cost(b) || a.dish.id.localeCompare(b.dish.id));
  };

  let candidates = canOffer ? rankCandidates() : [];
  // An unfiltered search that returned nothing already covers every narrower one.
  const cityIsEmpty = searches.some((t) => Object.keys(t.args).length === 0 && (t.result as { total_results?: number } | null)?.total_results === 0);
  if (canOffer && !cityIsEmpty && !candidates.length) {
    // Keep every limit; relax only the part that failed (the conflicting word, the describing words, or the restaurant).
    const query = conflicts.length || place ? wanted.join(' ') : ingredient ?? head;
    const found = await read('search_restaurants', {
      ...(query ? { query } : {}),
      ...(cap !== null ? { max_price: Math.floor(cap / quantity) } : {}),
      ...(maxEta !== undefined ? { max_eta_minutes: maxEta } : {}),
      ...(spice ? { spice } : {}),
      ...(vegOnly ? { veg_only: true } : {}),
    });
    if (found && !found.isError) {
      entries = observedEntries(traces, conflictWords);
      candidates = rankCandidates();
    }
  }

  let choice: Entry | undefined;
  let cartNote = '';
  if (candidates.length) {
    const res = await read('view_cart', {});
    const cart = res && !res.isError
      ? res.data as { restaurant_id?: string | null; restaurant_name?: string | null; total_inr?: number; items?: Array<{ dish_id: string }> } : null;
    if (cart && Array.isArray(cart.items)) {
      const items = cart.items;
      choice = candidates.find((e) => (items.length === 0 || cart.restaurant_id === e.venue.id) &&
        !items.some((i) => i.dish_id === e.dish.id) && (cap === null || (cart.total_inr !== undefined && cart.total_inr + cost(e) <= cap)));
      if (!choice && items.length) {
        const at = cart.restaurant_name ?? 'a restaurant';
        cartNote = say(lang, ` Your cart already has items from ${at}, and nothing I found can be added to it within your limits.`,
          ` Aapke cart mein pehle se ${at} ke items hain, aur aapki limits mein uske saath kuch add nahi ho sakta.`, ` आपके कार्ट में पहले से ${at} के आइटम हैं, और आपकी सीमा में उनके साथ कुछ नहीं जुड़ सकता।`);
      }
    }
  }

  const asked = targets.join(' ');
  const allergens = [...new Set([...profile.allergens, ...avoid])];
  const limits = [
    say(lang, `${profile.diet === 'nonveg' ? 'non-veg' : profile.diet} profile`, `${profile.diet} profile`, `${profile.diet} प्रोफ़ाइल`),
    ...(allergens.length ? [say(lang, `avoiding ${allergens.map((a) => a.replace('_', ' ')).join(', ')}`, `bina ${allergens.map((a) => a.replace('_', ' ')).join(', ')} ke`, `बिना ${allergens.map((a) => a.replace('_', ' ')).join(', ')} के`)] : []),
    ...(cap !== null ? [say(lang, `within ₹${cap} total`, `total ₹${cap} tak`, `कुल ₹${cap} तक`)] : []),
    ...(maxEta !== undefined ? [say(lang, `within ${maxEta} minutes`, `${maxEta} min ke andar`, `${maxEta} मिनट के अंदर`)] : []),
  ].join(', ');
  const placeSeen = place !== null && traces.some((t) => venuesOf(t).some(({ venue }) => venue.city?.toLowerCase() === profile.city.toLowerCase() && isPlace(venue.name, place)));
  // Everything that matched is ruled out by an allergy the user named in chat: say that, not "not found".
  const ruledOut = conflicts.length ? undefined : entries.find((e) => inCity(e) && isRequested(e) && targets.length > 0 && targets.every((t) => hasFoodWord(foodWords(e.dish.name), t)) && !avoided(e) && e.dish.allergens?.some((a) => avoid.includes(a)));
  const culprit = ruledOut?.dish.allergens?.find((a) => avoid.includes(a))?.replace('_', ' ');
  const lead = culprit ? say(lang, `The ${asked} I found lists ${culprit}, which you said you are allergic to, so I haven't added it.`,
    `Jo ${asked} mila usmein ${culprit} listed hai, aur aapko ${culprit} se allergy hai, isliye add nahi kiya.`, `जो ${asked} मिला उसमें ${culprit} दर्ज है, और आपको ${culprit} से एलर्जी है, इसलिए नहीं जोड़ा।`)
    : conflicts.length
    ? say(lang, `I can't add ${asked} because ${conflicts[0].reason}.`, `Main ${asked} add nahi kar sakta: ${conflicts[0].reason}.`, `मैं ${asked} नहीं जोड़ सकता: ${conflicts[0].reason}.`)
    : place && !placeSeen
      ? say(lang, `I couldn't find a restaurant called "${place}" in the ${profile.city} results I checked.`, `${profile.city} mein "${place}" naam ka restaurant mujhe nahi mila.`, `${profile.city} में "${place}" नाम का रेस्टोरेंट मुझे नहीं मिला।`)
      : lang && lang !== 'en' ? say(lang, '', `${asked ? `"${asked}"` : 'Aisi koi dish'}${place ? ` ${place} par` : ''} ${profile.city} mein nahi mili (${limits}).`, `${asked ? `"${asked}"` : 'ऐसी कोई डिश'}${place ? ` ${place} पर` : ''} ${profile.city} में नहीं मिली (${limits})।`)
      : `I couldn't find ${asked ? `"${asked}"` : 'a suitable dish'}${place ? ` at ${place}` : ''} available in the ${profile.city} options I checked (${limits}).`;

  if (choice && quantity !== null) {
    // A saved budget is a soft preference (only a stated cap is enforced), so an offer above it is
    // allowed, but the user is told before being asked: "10× Chilli Paneer for ₹3,410" against ₹400.
    const total = cost(choice);
    const budgetNote = cap === null && profile.defaultBudget > 0 && total > profile.defaultBudget
      ? say(lang, ` That is above your saved ₹${profile.defaultBudget} budget.`, ` Yeh aapke saved ₹${profile.defaultBudget} budget se zyada hai.`, ` यह आपके सेव किए ₹${profile.defaultBudget} के बजट से ज़्यादा है।`) : '';
    const offer = describeOffer(choice.dish, quantity, allergens, lang) + budgetNote;
    const reply = !conflicts.length && isRequested(choice)
      ? say(lang, `I found a match in ${profile.city}: ${offer} Would you like me to add it?`, `${profile.city} mein yeh mila: ${offer} Add kar doon?`, `${profile.city} में यह मिला: ${offer} जोड़ दूँ?`)
      : `${lead} ${say(lang, `${targets.length ? 'The closest option I found is' : 'An open option from another restaurant is'} ${offer} Would you like me to add it instead?`,
        `${targets.length ? 'Sabse milta-julta option' : 'Doosre restaurant ka ek option'}: ${offer} Iski jagah yeh add kar doon?`, `${targets.length ? 'सबसे मिलता-जुलता विकल्प' : 'दूसरे रेस्टोरेंट का एक विकल्प'}: ${offer} इसकी जगह यह जोड़ दूँ?`)}`;
    return {
      reply, asks: true,
      pendingAlternative: { dishId: choice.dish.id, quantity, total: cost(choice), filters: {}, jain },
    };
  }
  // Nothing close exists: name what IS open within the same limits, so the reply is not a dead end.
  if (canOffer && !cityIsEmpty && !cartNote) {
    const found = await read('search_restaurants', {
      ...(cap !== null ? { max_price: Math.floor(cap / quantity) } : {}),
      ...(maxEta !== undefined ? { max_eta_minutes: maxEta } : {}),
      ...(vegOnly ? { veg_only: true } : {}),
    });
    if (found && !found.isError) entries = observedEntries(traces, conflictWords);
    const venues = new Set<string>();
    const open = rankCandidates(true).filter((e) => e.venue.name && !venues.has(e.venue.name) && venues.add(e.venue.name)).slice(0, 3);
    if (open.length) {
      const noDish = place && !placeSeen && asked ? say(lang, ` I couldn't find any ${asked} there that fits your profile either.`, ` ${asked} bhi aapki profile ke hisaab se nahi mila.`, ` ${asked} भी आपकी प्रोफ़ाइल के हिसाब से नहीं मिला।`) : '';
      const list = open.map((e) => `• **${e.dish.name}** from ${e.venue.name}: ₹${e.dish.price_inr}${e.row.eta_minutes ? say(lang, `, about ${e.row.eta_minutes} min`, `, lagbhag ${e.row.eta_minutes} min`, `, लगभग ${e.row.eta_minutes} मिनट`) : ''}`).join('\n');
      return {
        reply: say(lang, `${lead}${noDish} Your cart is unchanged. These are open now and fit your limits:\n${list}${input.canAsk ? '\nWhich of these sounds good, or what else should I look for?' : ''}`,
          `${lead}${noDish} Cart mein kuch nahi badla. Abhi yeh khule hain aur aapki limits mein hain:\n${list}${input.canAsk ? '\nInmein se kuch chalega, ya kuch aur dhoondhoon?' : ''}`,
          `${lead}${noDish} कार्ट में कुछ नहीं बदला। अभी ये खुले हैं और आपकी सीमा में हैं:\n${list}${input.canAsk ? '\nइनमें से कुछ चलेगा, या कुछ और ढूँढूँ?' : ''}`),
        asks: input.canAsk,
      };
    }
  }
  const statement = say(lang, `${lead}${cartNote || ` I don't have a verified alternative to suggest in ${profile.city}.`} Your cart is unchanged.`,
    `${lead}${cartNote || ' Iske badle abhi koi pakka option nahi hai.'} Cart mein kuch nahi badla.`, `${lead}${cartNote || ' इसके बदले अभी कोई पक्का विकल्प नहीं है।'} कार्ट में कुछ नहीं बदला।`);
  return input.canAsk
    ? { reply: `${statement} ${say(lang, `Would you like to try a different ${place ? 'restaurant or dish' : 'dish or cuisine'}?`, 'Kuch aur try karein?', 'कुछ और देखें?')}`, asks: true }
    : { reply: statement, asks: false };
}
