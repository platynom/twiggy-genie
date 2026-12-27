/**
 * What: Writes the reply when a live-model turn ends without finding the dish, cuisine or restaurant
 *       the user tried to order, and picks at most one verified alternative to offer.
 * Why: The model's own end-of-search text named dishes no tool had returned. Here every dish, price
 *      and restaurant comes from a tool result, and eligibility is the server's verdict.
 * Limits: at most two extra searches plus one view_cart, all read-only and traced by the caller.
 *         Returns null (the model's reply stands) for browsing, edits, and any request it did match.
 * Called by: src/agent/loop.ts, tests/agent/unavailable-order.test.ts.
 */
import { expandAllergen, isCatalogCheckable } from '@/domain/allergens';
import { extractMaxEta, extractQuantity, extractSpice } from './mock-parsers';
import {
  describeOffer, findObservedDish, foodWords, hasFoodWord, profileConflicts, requestedTargetTokens, type ObservedDish,
} from './request-guards';
import type { AgentSessionState, ToolTraceEntry, UserProfileSummary } from './types';

export interface UnavailableOrderInput {
  message: string;
  profile: UserProfileSummary;
  spendCapInr?: number | null;
  /** Live array: `read` appends its own entry. */
  traces: ToolTraceEntry[];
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
// Requirements the tools cannot confirm for a single dish: no alternative is offered.
const UNCHECKED = /\b(?:tomorrow|later|rated|rating|stars?)\b/i;
const TIME = /\b(?:min(?:ute)?s?|hours?|hrs?)\b/i;
// Vocabulary words that come from restaurant names and do not describe food.
const VENUE_WORDS = new Set(['house', 'corner', 'point', 'hub', 'express', 'junction', 'kitchen', 'cafe', 'darbar', 'royal', 'urban',
  'spice', 'large', 'regular', 'special', 'combo', 'desi', 'sweet', 'green']);

const RESTRICTION = /\b(?:allergic\s+to|without|no|avoid(?:ing)?|except|not)\b[^,.;!?\n]*?(?=[,.;!?\n]|\s(?:but|under|below|within|for|from|please|i|in)\b|$)|\b[\p{L}_]+[-\s](?:free|allerg(?:y|ies))\b|\b(?:vegan|eggless)\b/giu;

/** Splits "no X" / "allergic to X" / "X free" from what the user wants. Unknown restrictions are `unclear`. */
function splitRestrictions(message: string) {
  const avoid = new Set<string>();
  let unclear = false;
  const wanted = message.replace(RESTRICTION, (clause) => {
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

const POSSESSIVE_PLACE = /\b(\p{L}{4,}['’]s)\s+(\p{L}+)/u;
const NOT_A_PLACE = /^(?:today|tonight|tomorrow|what|that|there|here|where|chef|everyone|mother|father|brother|sister|wife|husband|friend|children|kids|valentine|genie)['’]s$/i;

/** The restaurant named after "from" ("Spice House 7", "Andhra Bhavan") or before a dish ("Meghana's biryani"). */
export function requestedRestaurant(message: string, city: string): string | null {
  const owner = POSSESSIVE_PLACE.exec(message);
  const possessive = owner && !NOT_A_PLACE.test(owner[1]) && requestedTargetTokens(owner[2]).length ? owner : null;
  const name = (NUMBERED_PLACE.exec(message) ?? CAPITALISED_PLACE.exec(message) ?? possessive)?.[1];
  return name && !name.toLowerCase().includes(city.toLowerCase()) ? name : null;
}

export const isPlace = (name: string | undefined, requested: string) =>
  `${foodWords(name ?? '').join(' ')} `.startsWith(`${foodWords(requested).join(' ')} `);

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
  if (BROWSING.test(message) || EDITING.test(message)) return null;

  const place = requestedRestaurant(message, profile.city);
  const text = place ? message.replace(place, ' ') : message;
  const { wanted: wantedText, avoid, unclear } = splitRestrictions(text);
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
      if (!choice && items.length) cartNote = ` Your cart already has items from ${cart.restaurant_name ?? 'a restaurant'}, and nothing I found can be added to it within your limits.`;
    }
  }

  const asked = targets.join(' ');
  const allergens = [...new Set([...profile.allergens, ...avoid])];
  const limits = [
    `${profile.diet === 'nonveg' ? 'non-veg' : profile.diet} profile`,
    ...(allergens.length ? [`avoiding ${allergens.map((a) => a.replace('_', ' ')).join(', ')}`] : []),
    ...(cap !== null ? [`within ₹${cap} total`] : []),
    ...(maxEta !== undefined ? [`within ${maxEta} minutes`] : []),
  ].join(', ');
  const placeSeen = place !== null && traces.some((t) => venuesOf(t).some(({ venue }) => venue.city?.toLowerCase() === profile.city.toLowerCase() && isPlace(venue.name, place)));
  const lead = conflicts.length
    ? `I can't add ${asked} because ${conflicts[0].reason}.`
    : place && !placeSeen
      ? `I couldn't find a restaurant called "${place}" in the ${profile.city} results I checked.`
      : `I couldn't find ${asked ? `"${asked}"` : 'a suitable dish'}${place ? ` at ${place}` : ''} available in the ${profile.city} options I checked (${limits}).`;

  if (choice && quantity !== null) {
    // A saved budget is a soft preference (only a stated cap is enforced), so an offer above it is
    // allowed, but the user is told before being asked: "10× Chilli Paneer for ₹3,410" against ₹400.
    const total = cost(choice);
    const budgetNote = cap === null && profile.defaultBudget > 0 && total > profile.defaultBudget
      ? ` That is above your saved ₹${profile.defaultBudget} budget.` : '';
    const offer = describeOffer(choice.dish, quantity, allergens) + budgetNote;
    const reply = !conflicts.length && isRequested(choice)
      ? `I found a match in ${profile.city}: ${offer} Would you like me to add it?`
      : `${lead} ${targets.length ? 'The closest option I found is' : 'An open option from another restaurant is'} ${offer} Would you like me to add it instead?`;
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
      const noDish = place && !placeSeen && asked ? ` I couldn't find any ${asked} there that fits your profile either.` : '';
      const list = open.map((e) => `• **${e.dish.name}** from ${e.venue.name}: ₹${e.dish.price_inr}${e.row.eta_minutes ? `, about ${e.row.eta_minutes} min` : ''}`).join('\n');
      return {
        reply: `${lead}${noDish} Your cart is unchanged. These are open now and fit your limits:\n${list}${input.canAsk ? '\nWhich of these sounds good, or what else should I look for?' : ''}`,
        asks: input.canAsk,
      };
    }
  }
  const statement = `${lead}${cartNote || ` I don't have a verified alternative to suggest in ${profile.city}.`} Your cart is unchanged.`;
  return input.canAsk
    ? { reply: `${statement} Would you like to try a different ${place ? 'restaurant or dish' : 'dish or cuisine'}?`, asks: true }
    : { reply: statement, asks: false };
}
