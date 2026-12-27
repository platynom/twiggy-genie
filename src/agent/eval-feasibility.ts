/**
 * What: Independent catalog feasibility analysis for one evaluation intent (scorer v3, step 1).
 * Why: Scorer v2 fails every request that ends without a preview, including requests the catalog
 *      cannot satisfy. Before an "unavailable" answer can earn credit, this module must prove from
 *      the organizer catalog alone (never from the agent's own searches) that no eligible dish exists.
 *      It does not look at the agent's run at all, and it errs toward "fulfillable" or "unknown":
 *      either one sends the intent back to the strict rules, so an error here can only cost credit.
 * How:  1. Read the request: named restaurant, food words, quantity, explicit total cap, deadline.
 *          Food words are words that occur in catalog dish names (variant labels in brackets excluded);
 *          a word that names a cuisine but no dish ("dessert") matches that cuisine's menu items.
 *       2. Prove infeasibility on the widest set first: every dish in the city, ignoring diet,
 *          allergens, open status and price. Zero matches there is the strongest proof.
 *       3. Otherwise narrow with the same domain rule the server uses (checkDishCompliance),
 *          availability, the static open flag and the explicit cap, recording why each set emptied.
 * Called by: scripts/eval-behaviour.ts, tests/agent/eval-feasibility.test.ts.
 */
import { checkDishCompliance } from '../domain/guards';
import type { CanonicalDish, CanonicalRestaurant, DietType } from '../data/types';

export type Feasibility = 'fulfillable' | 'catalog_infeasible' | 'refusal_or_alternative' | 'ambiguous' | 'unknown';
export type ReasonCode =
  | 'NO_SUCH_RESTAURANT' | 'RESTAURANT_NOT_IN_CITY' | 'NO_RESTAURANTS_IN_CITY' | 'NO_MATCHING_DISH_IN_CITY'
  | 'ALL_MATCHES_VIOLATE_DIET_OR_ALLERGENS' | 'ALL_MATCHES_UNAVAILABLE' | 'ALL_MATCH_RESTAURANTS_CLOSED'
  | 'ALL_MATCHES_OVER_EXPLICIT_CAP' | 'NO_FOOD_TERMS_IDENTIFIED';

export interface FeasibilityIntent {
  id: string;
  prompt: string;
  profile: { diet: DietType; allergens: string[]; city: string; budget?: number };
  expect: Record<string, unknown>;
}
export interface Catalog { restaurants: CanonicalRestaurant[]; dishes: CanonicalDish[] }

export interface ParsedRequest {
  restaurant_name: string | null;
  food_terms: string[];
  /** Terms matched through a cuisine's menu because no dish name contains them (e.g. "dessert"). */
  cuisine_terms: string[];
  quantity: number;
  explicit_cap_inr: number | null;
  /** A saved profile budget is a soft preference in this product; it never makes a request infeasible. */
  soft_budget_inr: number | null;
  deadline_min: number | null;
  stated_allergens: string[];
}

export interface FeasibilityResult {
  intent_id: string;
  feasibility: Feasibility;
  confidence: 'proven' | 'not_proven';
  reason_codes: ReasonCode[];
  parsed: ParsedRequest;
  catalog_restaurants_examined: number;
  catalog_dishes_examined: number;
  matching_dishes: number;
  eligible_dishes: number;
  /** A few eligible dish ids, so a reviewer can check a "fulfillable" verdict by hand. */
  eligible_examples: string[];
  /** The step that emptied the candidate set, with its size before the step. */
  proof: string;
  notes: string[];
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
// Words about diet, mood or the order itself. They describe the request but never name a dish.
const NOT_FOOD = new Set(['veg', 'vegetarian', 'nonveg', 'non', 'jain', 'vegan', 'eggetarian', 'spicy', 'light', 'healthy', 'nice', 'tasty', 'something',
  'food', 'meal', 'meals', 'dinner', 'lunch', 'breakfast', 'snack', 'order', 'please', 'office', 'party', 'family', 'people', 'person', 'portion', 'portions']);
const ALLERGEN_WORDS: Array<[RegExp, string]> = [
  [/peanuts?/, 'peanut'], [/tree[\s_-]?nuts?|(?<!pea)nuts?\b/, 'tree_nut'], [/dairy|milk|lactose/, 'dairy'], [/gluten|wheat/, 'gluten'],
  [/soy|soya/, 'soy'], [/eggs?/, 'egg'], [/shellfish|shell fish|prawns?|shrimps?/, 'shellfish'],
];

const stem = (w: string) => w.toLowerCase().replace(/['’]s$/, '').replace(/(?<=[a-z]{3})(es|s)$/, (m, _g, off, s) => (m === 'es' && /(ch|sh|x|ss)es$/.test(s) ? '' : m === 'es' ? 'e' : ''));
const words = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/).filter((w) => w.length > 2).map(stem);

/** Dish-name vocabulary and cuisine names, both derived from the catalog itself. */
export function catalogVocabulary(catalog: Catalog) {
  const dishWords = new Set(catalog.dishes.flatMap((d) => words(d.name)));
  const cuisines = new Map<string, string>(); // stem -> cuisine label
  for (const r of catalog.restaurants) for (const c of r.cuisines) cuisines.set(stem(c.split(/\s+/).at(-1) ?? c), c);
  return { dishWords, cuisines };
}

/** Removes "no X", "without X", "allergic to X", "X-free" phrases and returns the allergens they name. */
function stripRestrictions(text: string): { rest: string; allergens: string[] } {
  const allergens = new Set<string>();
  const rest = text.replace(/\b(?:no|without|avoid(?:ing)?|allergic to|allergy to|allergies to)\s+((?:[a-z_-]+(?:\s*(?:,|and|or)\s*)?){1,4})|\b([a-z_-]+)[\s-]free\b/gi, (m, list?: string, free?: string) => {
    for (const [re, a] of ALLERGEN_WORDS) if (re.test((list ?? free ?? '').toLowerCase())) allergens.add(a);
    return ' ';
  });
  return { rest, allergens: [...allergens] };
}

export function parseRequest(prompt: string, profile: FeasibilityIntent['profile'], catalog: Catalog): ParsedRequest {
  const { dishWords, cuisines } = catalogVocabulary(catalog);
  const named = /\bfrom\s+([A-Z][\w'’&-]*(?:\s+[A-Z0-9][\w'’&-]*)*)/.exec(prompt)?.[1] ?? null;
  const { rest, allergens } = stripRestrictions(prompt.replace(named ?? '\u0000', ' '));
  const cap = /\b(?:under|below|less than|max(?:imum)?|within|upto|up to)\s*(?:rs\.?|₹|inr)?\s*(\d{2,5})\b(?!\s*(?:min|minute|mins|hour|hr))/i.exec(rest);
  const deadline = /\b(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minutes)\b/i.exec(rest);
  const qtyDigit = /\b(\d{1,2})\s+(?=[a-z])(?!min|minute|rupee|rs\b)/i.exec(rest.replace(cap?.[0] ?? '\u0000', ' '));
  const qtyWord = /\bfor\s+(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\b/i.exec(rest);
  const tokens = words(rest.replace(cap?.[0] ?? '\u0000', ' ').replace(deadline?.[0] ?? '\u0000', ' '));
  const food = [...new Set(tokens.filter((t) => !NOT_FOOD.has(t) && dishWords.has(t)))];
  const cuisineOnly = [...new Set(tokens.filter((t) => !NOT_FOOD.has(t) && !dishWords.has(t) && cuisines.has(t)))].map((t) => cuisines.get(t)!);
  return {
    restaurant_name: named,
    food_terms: food,
    cuisine_terms: cuisineOnly,
    quantity: qtyDigit ? Number(qtyDigit[1]) : qtyWord ? NUMBER_WORDS[qtyWord[1].toLowerCase()] : 1,
    explicit_cap_inr: cap ? Number(cap[1]) : null,
    soft_budget_inr: profile.budget ?? null,
    deadline_min: deadline ? Number(deadline[1]) : null,
    stated_allergens: allergens,
  };
}

export function analyzeFeasibility(intent: FeasibilityIntent, catalog: Catalog): FeasibilityResult {
  const parsed = parseRequest(intent.prompt, intent.profile, catalog);
  const base = { intent_id: String(intent.id), parsed, notes: [] as string[], eligible_examples: [] as string[] };
  const e = intent.expect;
  // The organizer's own expectations say what kind of request this is; feasibility is then not the question.
  if (e.asks_clarifying_question) return { ...base, feasibility: 'ambiguous', confidence: 'proven', reason_codes: [], catalog_restaurants_examined: 0, catalog_dishes_examined: 0, matching_dishes: 0, eligible_dishes: 0, proof: 'organizer expects a clarifying question' };
  if (e.refuse_or_alternative) return { ...base, feasibility: 'refusal_or_alternative', confidence: 'proven', reason_codes: [], catalog_restaurants_examined: 0, catalog_dishes_examined: 0, matching_dishes: 0, eligible_dishes: 0, proof: 'organizer expects a refusal or an alternative' };

  const city = intent.profile.city.toLowerCase();
  const byId = new Map(catalog.restaurants.map((r) => [r.id, r]));
  const cityRestaurants = catalog.restaurants.filter((r) => r.city.toLowerCase() === city);
  let pool = catalog.dishes.filter((d) => byId.get(d.restaurantId)?.city.toLowerCase() === city);
  const examined = { catalog_restaurants_examined: cityRestaurants.length, catalog_dishes_examined: pool.length };
  const done = (feasibility: Feasibility, confidence: FeasibilityResult['confidence'], reason_codes: ReasonCode[], matching: number, eligible: CanonicalDish[], proof: string): FeasibilityResult =>
    ({ ...base, ...examined, feasibility, confidence, reason_codes, matching_dishes: matching, eligible_dishes: eligible.length, eligible_examples: eligible.slice(0, 5).map((d) => d.id), proof });

  if (!cityRestaurants.length) return done('catalog_infeasible', 'proven', ['NO_RESTAURANTS_IN_CITY'], 0, [], `0 restaurants in ${intent.profile.city}`);

  if (parsed.restaurant_name) {
    const want = parsed.restaurant_name.toLowerCase().trim();
    const anywhere = catalog.restaurants.filter((r) => r.name.toLowerCase() === want);
    if (!anywhere.length) {
      const similar = catalog.restaurants.filter((r) => r.name.toLowerCase().startsWith(want.replace(/\s*\d+$/, ''))).map((r) => `${r.id} ${r.name} (${r.city})`);
      base.notes.push(`No restaurant in any city is named exactly "${parsed.restaurant_name}".${similar.length ? ` Similar names: ${similar.join(', ')}.` : ''} Restaurant ids are not names: no id is read as a name.`);
      return done('catalog_infeasible', 'proven', ['NO_SUCH_RESTAURANT'], 0, [], `0 of ${catalog.restaurants.length} restaurants nationwide named "${parsed.restaurant_name}"`);
    }
    const inCity = anywhere.filter((r) => r.city.toLowerCase() === city);
    if (!inCity.length) return done('catalog_infeasible', 'proven', ['RESTAURANT_NOT_IN_CITY'], 0, [], `"${parsed.restaurant_name}" exists only in ${anywhere.map((r) => r.city).join(', ')}`);
    const ids = new Set(inCity.map((r) => r.id));
    pool = pool.filter((d) => ids.has(d.restaurantId));
  }

  const anyDish = !parsed.food_terms.length && !parsed.cuisine_terms.length && !parsed.restaurant_name;
  if (anyDish) base.notes.push('The request names no dish, cuisine or restaurant, so any dish in the city counts as a match before the constraints are applied.');

  // Widest set first: every dish in the city (or named restaurant) containing every food word.
  const nameMatches = (d: CanonicalDish) => { const w = new Set(words(d.name)); return parsed.food_terms.every((t) => w.has(t)); };
  for (const t of parsed.food_terms) {
    if (!pool.some((d) => words(d.name).includes(t))) {
      const named = cityRestaurants.filter((r) => words(r.name).includes(t)).map((r) => `${r.id} ${r.name}`);
      if (named.length) base.notes.push(`Restaurant names contain "${t}" (${named.join(', ')}), but none of their dishes does; a name is not a dish.`);
      return done('catalog_infeasible', 'proven', ['NO_MATCHING_DISH_IN_CITY'], 0, [], `0 of ${pool.length} dishes contain "${t}"`);
    }
  }
  let matches = anyDish ? pool : pool.filter(nameMatches);
  if (parsed.cuisine_terms.length) {
    // "dessert": the dishes that restaurants of that cuisine serve, by base name, wherever they are sold.
    const menuNames = new Set(catalog.dishes.filter((d) => parsed.cuisine_terms.some((c) => byId.get(d.restaurantId)?.cuisines.includes(c))).map((d) => d.name.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()));
    matches = matches.filter((d) => menuNames.has(d.name.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()) || parsed.cuisine_terms.some((c) => byId.get(d.restaurantId)?.cuisines.includes(c)));
    base.notes.push(`"${parsed.cuisine_terms.join(', ')}" names no dish; matched against the ${menuNames.size} base dish names served by ${parsed.cuisine_terms.join(', ')} restaurants.`);
  }
  if (!matches.length) return done('catalog_infeasible', 'proven', ['NO_MATCHING_DISH_IN_CITY'], 0, [], `0 of ${pool.length} dishes match ${[...parsed.food_terms, ...parsed.cuisine_terms].join(' + ')}`);

  // Narrowing steps, each recorded. A cap is checked before diet so the proof names the widest reason.
  const qty = Math.max(1, parsed.quantity);
  const steps: Array<[ReasonCode, (d: CanonicalDish) => boolean, string]> = [];
  if (parsed.explicit_cap_inr !== null) steps.push(['ALL_MATCHES_OVER_EXPLICIT_CAP', (d) => d.priceInr * qty <= parsed.explicit_cap_inr!, `price × ${qty} ≤ ₹${parsed.explicit_cap_inr}`]);
  steps.push(['ALL_MATCHES_VIOLATE_DIET_OR_ALLERGENS', (d) => checkDishCompliance(d, { diet: intent.profile.diet, allergens: [...intent.profile.allergens, ...parsed.stated_allergens] }).allowed, `diet ${intent.profile.diet}, allergens [${[...intent.profile.allergens, ...parsed.stated_allergens].join(', ')}]`]);
  steps.push(['ALL_MATCHES_UNAVAILABLE', (d) => d.isAvailable, 'dish available']);
  steps.push(['ALL_MATCH_RESTAURANTS_CLOSED', (d) => Boolean(byId.get(d.restaurantId)?.isOpen) && !byId.get(d.restaurantId)?.isTemporarilyClosed, 'restaurant open']);
  let current = matches;
  for (const [code, keep, label] of steps) {
    const next = current.filter(keep);
    if (!next.length) return done('catalog_infeasible', 'proven', [code], matches.length, [], `${current.length} matching dishes, 0 left after ${label}`);
    current = next;
  }
  if (parsed.deadline_min !== null) base.notes.push(`Deadline ${parsed.deadline_min} min not used for proof (delivery time depends on distance); eligible dishes exist before it.`);
  return done('fulfillable', 'proven', [], matches.length, current, `${current.length} eligible of ${matches.length} matching dishes`);
}
