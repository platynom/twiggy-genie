/**
 * What: Deterministic checks the agent loop applies around the live model's decisions.
 *   1. isVagueFoodRequest: "something nice", "kuch achha", "I'm hungry" name nothing to order,
 *      so Genie asks ONE question before any tool call (no model call, no cart change).
 *   2. findObservedDish: the model may only add a dish that a tool returned in this turn
 *      (a menu, a search sample or the cart). A guessed dish ID is sent back as an error.
 *   3. checkRequestedTarget: when the user named a dish or cuisine and the dish the model
 *      wants to add does not match it, the add becomes an offer the user must accept.
 * Why: Live evaluation (26-27 Dec) showed Gemini adding a never-looked-up dish for
 *      "something nice" and silently replacing "egg fried rice" (egg allergy) with Kung Pao
 *      Chicken. The system prompt already forbade both; these checks enforce it in code.
 * Called by: src/agent/loop.ts, tests/agent/request-guards.test.ts.
 */
import { expandAllergen, isRecognizedAllergen } from '@/domain/allergens';
import { FOOD_VOCABULARY } from './food-vocabulary';

const words = (text: string) =>
  text.toLowerCase().normalize('NFKC').replace(/[’']/g, '').match(/[\p{L}\p{N}₹]+/gu) ?? [];

// Words that carry no information about WHAT to order.
const VAGUE_FILLER = new Set([
  'something', 'anything', 'some', 'food', 'khana', 'khaana', 'nice', 'good', 'tasty', 'great', 'delicious', 'yummy',
  'achha', 'accha', 'acha', 'achchha', 'acchha', 'badhiya', 'mast', 'kuch', 'koi', 'bhi', 'i', 'im', 'am', 'me', 'my', 'get', 'give', 'order',
  'want', 'wanna', 'would', 'like', 'please', 'pls', 'plz', 'hungry', 'bhookh', 'bhook', 'bhukh', 'lagi', 'lag', 'rahi', 'hai', 'eat',
  'to', 'a', 'an', 'the', 'for', 'can', 'you', 'could', 'mujhe', 'chahiye', 'de', 'do', 'dedo', 'dena', 'lao', 'mangwa', 'mangao',
  'dish', 'meal', 'bring', 'really', 'very', 'so', 'just', 'now', 'hey', 'hi', 'hello', 'genie', 'starving', 'feel', 'feeling', 'what',
  'should', 'up', 'yaar', 'bro', 'kar', 'karo',
]);
const VAGUE_ANCHOR = new Set(['something', 'anything', 'food', 'khana', 'khaana', 'hungry', 'kuch', 'bhookh', 'bhook', 'bhukh', 'starving', 'eat', 'nice', 'good', 'tasty', 'achha', 'accha', 'acha']);

/** True when the message names nothing to order: no dish, cuisine, diet, budget, quantity or delegation. */
export function isVagueFoodRequest(message: string): boolean {
  const tokens = words(message);
  if (tokens.length === 0 || tokens.length > 10) return false;
  return tokens.every((t) => VAGUE_FILLER.has(t)) && tokens.some((t) => VAGUE_ANCHOR.has(t));
}

export const VAGUE_REQUEST_QUESTION =
  'Happy to help. What are you in the mood for: something spicy, something light, a particular cuisine, or a dessert?';

export interface ObservedDish {
  id: string;
  name: string;
  price_inr: number | null;
  allergens: string[] | null;
  restaurant_name: string | null;
  cuisines: string[];
  /** 'cart' when the dish is already in the cart (a quantity change, not a new choice). */
  source: 'menu' | 'search' | 'cart';
  /**
   * The server's own verdict for this user, as returned by the tool: get_menu's allowed_for_you
   * (diet, allergens, missing allergen data fail closed, availability) plus the restaurant being
   * open. search_restaurants only returns profile-compliant, available dishes, so a search sample
   * is eligible when its restaurant is open. Never recomputed here.
   */
  eligible: boolean;
  ineligibleReasons: string[];
}

type Observation = { tool: string; isError: boolean; data: unknown };
interface MenuData {
  restaurant?: { name?: string; cuisines?: string[]; is_open?: boolean };
  dishes?: Array<{ id: string; name: string; price_inr?: number; allergens?: string[] | null; is_available?: boolean; allowed_for_you?: boolean; blocked_reasons?: string[] }>;
}
interface SearchData { restaurants?: Array<{ name?: string; cuisines?: string[]; is_open?: boolean; sample_dishes?: Array<{ id?: string; name?: string; price_inr?: number; allergens?: string[] | null }> }> }
interface CartData { restaurant_name?: string | null; items?: Array<{ dish_id: string; dish_name: string; unit_price_inr?: number }> }

/** Finds a dish ID in what the tools returned during this turn. */
export function findObservedDish(observations: Observation[], dishId: string): ObservedDish | null {
  for (const o of [...observations].reverse()) {
    if (o.isError || !o.data || typeof o.data !== 'object') continue;
    if (o.tool === 'get_menu') {
      const m = o.data as MenuData;
      const d = m.dishes?.find((x) => x.id === dishId);
      if (d) {
        const reasons = [...(d.blocked_reasons ?? [])];
        if (d.allowed_for_you !== true && reasons.length === 0) reasons.push('not marked allowed for this profile');
        if (d.is_available === false && !reasons.some((r) => /unavailable/i.test(r))) reasons.push('currently unavailable');
        if (m.restaurant?.is_open === false) reasons.push('restaurant is closed');
        return { id: d.id, name: d.name, price_inr: d.price_inr ?? null, allergens: d.allergens ?? null, restaurant_name: m.restaurant?.name ?? null,
          cuisines: m.restaurant?.cuisines ?? [], source: 'menu', eligible: d.allowed_for_you === true && d.is_available !== false && m.restaurant?.is_open !== false,
          ineligibleReasons: reasons };
      }
    } else if (o.tool === 'search_restaurants') {
      for (const r of (o.data as SearchData).restaurants ?? []) {
        const d = r.sample_dishes?.find((x) => x.id === dishId);
        if (d) return { id: dishId, name: d.name ?? dishId, price_inr: d.price_inr ?? null, allergens: d.allergens ?? null, restaurant_name: r.name ?? null,
          cuisines: r.cuisines ?? [], source: 'search', eligible: r.is_open !== false, ineligibleReasons: r.is_open === false ? ['restaurant is closed'] : [] };
      }
    } else if (o.tool === 'add_to_cart' || o.tool === 'view_cart') {
      const c = o.data as CartData;
      const line = c.items?.find((x) => x.dish_id === dishId);
      // Already in the cart: a quantity change. add_to_cart re-runs every server check on it.
      if (line) return { id: dishId, name: line.dish_name, price_inr: line.unit_price_inr ?? null, allergens: null, restaurant_name: c.restaurant_name ?? null,
        cuisines: [], source: 'cart', eligible: true, ineligibleReasons: [] };
    }
  }
  return null;
}

// Words that describe constraints, quantities or tone rather than what the dish is.
const NOT_A_TARGET = new Set([
  ...VAGUE_FILLER, 'veg', 'vegetarian', 'veggie', 'vegan', 'nonveg', 'non', 'jain', 'eggetarian', 'pure', 'under', 'below', 'within', 'less',
  'than', 'max', 'maximum', 'budget', 'rs', 'rupees', 'inr', '₹', 'only', 'and', 'or', 'with', 'from', 'in', 'of', 'at', 'is', 'it', 'that',
  'arrives', 'arrive', 'arriving', 'delivered', 'delivery', 'minutes', 'mins', 'min', 'minute', 'hour', 'fast', 'quick', 'quickly', 'asap',
  'spicy', 'mild', 'hot', 'medium', 'extra', 'light', 'heavy', 'cheap', 'affordable', 'lunch', 'dinner', 'breakfast', 'snack', 'tonight',
  'today', 'now', 'two', 'three', 'four', 'five', 'six', 'one', 'ten', 'portions', 'portion', 'people', 'persons', 'person', 'plates', 'plate',
  'allergic', 'allergy', 'allergies', 'free', 'no', 'without', 'avoid', 'except', 'not', 'dont', 'cant', 'cannot', 'any', 'more', 'add',
  'show', 'find', 'search', 'need', 'make', 'repeat', 'usual', 'same', 'again', 'previous', 'last', 'item', 'items', 'cart', 'restaurant',
  'restaurants', 'place', 'near', 'nearby', 'best', 'top', 'rated', 'rating', 'popular', 'new', 'healthy', 'big', 'small', 'large',
  'filling', 'per', 'total', 'each', 'ke', 'andar', 'tak', 'wala', 'wali', 'chalega', 'dikhao', 'sirf', 'nahi', 'mat',
  'plan', 'menu', 'preview', 'checkout', 'confirm', 'surprise', 'choose', 'pick', 'decide', 'fine', 'okay', 'ok', 'whatever', 'they',
  'them', 'recommend', 'recommended', 'recommendation', 'suggest', 'suggestion', 'office', 'party', 'team', 'family', 'friends', 'home',
  'work', 'kids', 'guests', 'everyone', 'us', 'we', 'our', 'option', 'options', 'kind', 'type', 'style', 'version', 'please', 'thanks',
]);
const NEGATORS = new Set(['no', 'without', 'avoid', 'except', 'nahi', 'not']);
const singular = (t: string) => (t.length > 4 && t.endsWith('es') && /(?:ches|shes|xes)$/.test(t) ? t.slice(0, -2) : t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);

/** The words in a request that name a dish or cuisine ("egg fried rice" -> egg, fried, rice). */
export function requestedTargetTokens(message: string): string[] {
  const tokens = words(message);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const afterAllergy = /^allerg/.test(tokens[i - 1] ?? '') || (tokens[i - 1] === 'to' && /^allerg/.test(tokens[i - 2] ?? ''));
    if (NEGATORS.has(tokens[i - 1] ?? '') || afterAllergy || tokens[i + 1] === 'free' || /[\d₹]/.test(t) || NOT_A_TARGET.has(t) || t.length < 3) continue;
    const word = singular(t);
    // Only words that name food count: the catalog's own dish/cuisine/restaurant words, plus
    // common dishes it does not carry (so "pizza" is still a named target, not a free choice).
    if (FOOD_VOCABULARY.has(word) || COMMON_FOODS.has(word)) out.push(word);
  }
  return [...new Set(out)];
}

const COMMON_FOODS = new Set([
  'pizza', 'burger', 'pasta', 'sushi', 'sandwich', 'momo', 'kebab', 'kabab', 'naan', 'roti', 'chapati', 'samosa', 'soup', 'wrap',
  'cake', 'pastry', 'icecream', 'kulfi', 'lassi', 'coffee', 'tea', 'chai', 'juice', 'shake', 'milkshake', 'omelette', 'omelet', 'pulao',
  'korma', 'kofta', 'keema', 'haleem', 'nihari', 'shawarma', 'falafel', 'taco', 'burrito', 'waffle', 'pancake', 'donut', 'halwa', 'kheer',
  'jalebi', 'laddoo', 'ladoo', 'barfi', 'uttapam', 'appam', 'pongal', 'poha', 'dhokla', 'kachori', 'chowmein', 'dumpling', 'lamb', 'beef',
  'pork', 'shrimp', 'lobster', 'tofu', 'mushroom', 'corn', 'gobi', 'palak', 'rajma', 'kadhi', 'raita', 'fries', 'steak', 'salmon', 'tuna',
]);

const NON_VEG_WORDS = new Set(['chicken', 'mutton', 'lamb', 'fish', 'prawn', 'shrimp', 'crab', 'meat', 'beef', 'pork', 'keema', 'egg', 'omelette', 'omelet']);

// Foods that are themselves an allergen. An explicit list, because expandAllergen also corrects
// typos and would read an ordinary dish word such as "pasta" as "pista".
const ALLERGEN_FOODS = new Set(['prawn', 'shrimp', 'crab', 'lobster', 'paneer', 'butter', 'cheese', 'tofu', 'cashew', 'almond']);

export interface TargetCheck {
  ok: boolean;
  missing: string[];
  /** Missing words that the user's allergies or diet rule out (e.g. "egg" with an egg allergy). */
  conflicts: Array<{ word: string; reason: string }>;
}

/** Does the dish the model chose match what the user named? Words the dish/restaurant/cuisine lack are "missing". */
export function checkRequestedTarget(
  message: string, dish: ObservedDish, profile: { diet: string; allergens: string[] },
): TargetCheck {
  const targets = requestedTargetTokens(message);
  // A venue called "Biryani Express" is not evidence that a roll is biryani.
  const haystack = foodWords(`${dish.name} ${dish.cuisines.join(' ')}`);
  const missing = targets.filter((t) => !hasFoodWord(haystack, t));
  return { ok: missing.length === 0, missing, conflicts: profileConflicts(missing, profile) };
}

/** Lower-case singular words of a catalog name or a request. */
export const foodWords = (text: string): string[] => words(text).map(singular);

export const hasFoodWord = (haystack: string[], t: string): boolean =>
  haystack.some((h) => h === t || (t.length >= 5 && (h.startsWith(t) || (h.length >= 4 && t.startsWith(h)))));

/** Requested words the saved profile rules out: an allergen or its synonym ("prawn"), or a diet clash. */
export function profileConflicts(requested: string[], profile: { diet: string; allergens: string[] }): TargetCheck['conflicts'] {
  const conflicts: TargetCheck['conflicts'] = [];
  const own = new Set(profile.allergens);
  for (const w of requested) {
    const allergen = isRecognizedAllergen(w) || ALLERGEN_FOODS.has(w) ? expandAllergen(w).find((a) => own.has(a)) : undefined;
    if (allergen) {
      const name = allergen.replace('_', ' ');
      conflicts.push({ word: w, reason: `your profile lists ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name} allergy` });
    }
    else if (NON_VEG_WORDS.has(w) && profile.diet !== 'nonveg' && !(w.startsWith('egg') && profile.diet === 'eggetarian')) {
      conflicts.push({ word: w, reason: `your profile is set to ${profile.diet}` });
    }
  }
  return conflicts;
}

/** One honest question offering the dish as an alternative. Claims only what the catalog records. */
export function alternativeOffer(message: string, dish: ObservedDish, check: TargetCheck, quantity: number, profileAllergens: string[]): string {
  const asked = requestedTargetTokens(message).join(' ');
  const lead = check.conflicts.length
    ? `I can't add ${asked} because ${check.conflicts[0].reason}.`
    : `I couldn't find an exact match for "${asked}" that fits your profile.`;
  return `${lead} The closest option I found is ${describeOffer(dish, quantity, profileAllergens)} Would you like me to add it instead?`;
}

/** "2× Dish from Restaurant for ₹300." plus the recorded allergens, when the data supports it. */
export function describeOffer(dish: ObservedDish, quantity: number, profileAllergens: string[]): string {
  const price = dish.price_inr !== null ? ` for ₹${dish.price_inr * quantity}` : '';
  const where = dish.restaurant_name ? ` from ${dish.restaurant_name}` : '';
  // Only a statement the catalog data supports: the dish's recorded allergens, and only when the
  // server marked it eligible AND none of them is on the user's list. Unknown data says nothing.
  const listed = (dish.allergens ?? []).map((a) => a.replace('_', ' '));
  const clash = (dish.allergens ?? []).some((a) => profileAllergens.includes(a));
  const recorded = !dish.eligible || dish.allergens === null || clash || !profileAllergens.length
    ? ''
    : listed.length === 0
      ? ' The catalog lists no allergens for it.'
      : ` The catalog lists its allergens as ${listed.join(', ')}, which does not include ${profileAllergens.map((a) => a.replace('_', ' ')).join(' or ')}.`;
  return `${quantity}× ${dish.name}${where}${price}.${recorded}`;
}

const GENERIC_REASK = /\b(?:what|which)\b[^?]*\b(?:dish|dishes|cuisine|food|meal|restaurant|order|eat|have|mood)\b[^?]*\?/i;

/**
 * True when the reply only asks what the user wants although a search in this turn returned open
 * restaurants with sample dishes (search_restaurants lists only profile-compliant, available ones).
 * A question that names any restaurant or dish it found is a real question and is left alone.
 */
export function isGenericReask(reply: string, observations: Array<{ tool: string; isError: boolean; data: unknown }>): boolean {
  if (!GENERIC_REASK.test(reply)) return false;
  const text = reply.toLowerCase();
  const open = observations
    .filter((o) => o.tool === 'search_restaurants' && !o.isError)
    .flatMap((o) => (o.data as SearchData | null)?.restaurants ?? [])
    .filter((r) => r.is_open !== false);
  const names = open.flatMap((r) => [r.name, ...(r.sample_dishes ?? []).map((d) => d.name?.replace(/\s*\([^)]*\)\s*$/, ''))]);
  return open.some((r) => (r.sample_dishes ?? []).length > 0) && !names.some((n) => n && text.includes(n.toLowerCase()));
}
