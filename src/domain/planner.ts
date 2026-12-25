/**
 * What: Deterministic shared-meal planner for N portions, a total cap and several diners.
 * Why: "Feed four under ₹1,000, one Jain, one peanut allergy" needs exact integer arithmetic,
 *      every-diner eligibility and an honest "that won't fit", none of which belong in an LLM.
 *      Pure: no I/O, no randomness, no clock. The catalog is loaded by planner-catalog.ts.
 *
 * Shared-meal policy: every dish must suit EVERY diner (diet and allergens checked per diner with
 * the same guard as add_to_cart). One restaurant per plan. One catalog portion per diner is an
 * explicit, editable assumption, not a nutrition claim.
 *
 * Search scope: plans of one dish (all portions) or two different base dishes with an even split
 * (odd counts: the extra portion is tried on each dish). This scope always contains the
 * cheapest-eligible-dish plan, so if nothing fits, the lower bound
 * `portions × cheapest eligible price` > cap proves no plan of that many portions exists at all.
 *
 * Objective (lexicographic; never "maximise spend"; a ranking rule, not a claim of optimality):
 *   1. more lines matching the requested dish words (only when the user named some)
 *   2. no dessert-like items (meal suitability by a documented name list; the catalog has no category)
 *   2b. (groups only) stay at the group's current restaurant when a valid plan exists there
 *   3. variety: two different base dishes before one ("Jeera Rice" and "Jeera Rice (Large)" are one)
 *   4. higher portion-weighted dish rating
 *   5. shorter ETA (slowest dish's prep + travel, same formula as preview_order)
 *   6. lower total
 *   7. restaurant id, then dish ids (stable tie-break)
 * Called by: src/app/api/plan/*, src/domain/groups.ts, tests/domain/planner*.test.ts.
 */
import { isCatalogCheckable } from './allergens';
import { checkDishCompliance } from './guards';
import type { DinerRule } from './cart-constraints';

export const MAX_PORTIONS = 20;
export const MAX_LINE_QTY = 50;

export interface PlannerDish {
  id: string;
  name: string;
  priceInr: number;
  rating: number;
  prepMinutes: number;
  spiceLevel: number;
  isAvailable: boolean;
  vegType: string | null;
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
  allergens: string[] | null;
  tags: string[];
}

export interface PlannerRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  isOpen: boolean;
  travelMinutes: number;
  dishes: PlannerDish[];
}

export interface PlanRequest {
  portions: number;
  capInr: number | null;
  diners: DinerRule[];
  cuisine?: string | null;
  maxSpice?: number | null;
  maxEtaMinutes?: number | null;
  query?: string | null;
  /** Groups: prefer plans at this restaurant (guests' requests are there). */
  preferRestaurantId?: string | null;
}

export interface PlanLine { dish_id: string; name: string; quantity: number; unit_price_inr: number; line_total_inr: number; dessert_like: boolean }

export interface PlanProposal {
  restaurant_id: string;
  restaurant_name: string;
  lines: PlanLine[];
  portions: number;
  total_inr: number;
  per_person_paise: number;
  remaining_inr: number | null;
  eta_minutes: number;
  kind: 'portion_plan';
  meal_suitability: 'no_dessert_like_items' | 'contains_dessert_like_items';
  reasons: string[];
}

export type Infeasible =
  | { code: 'invalid_request'; message: string }
  | { code: 'unverifiable_allergen'; message: string; allergens: string[] }
  | { code: 'city_not_served'; message: string }
  | { code: 'no_open_restaurant'; message: string }
  | { code: 'no_eligible_dish'; message: string; removed: Record<string, number> }
  | { code: 'over_budget_proven'; message: string; cheapest: PlanProposal; gap_inr: number };

export interface PlanResult {
  ok: boolean;
  primary: PlanProposal | null;
  alternatives: Array<{ label: 'lower_cost' | 'earlier_arrival'; proposal: PlanProposal }>;
  infeasible: Infeasible | null;
  scope: string;
  policy: string;
  stats: { restaurants_considered: number; eligible_dishes: number; candidates_evaluated: number };
}

const DESSERT_LIKE = /\b(gulab jamun|rasmalai|brownie|custard|chikki|kulfi|kheer|halwa|jalebi|ladoo|laddu|barfi|payasam|ice ?cream|cake|pastry|mousse|falooda|lassi|shake|juice|coffee|tea|soda)\b/i;
export const SHARED_MEAL_POLICY = 'Every dish must suit every diner; one restaurant; one catalog portion per diner (editable).';
export const SEARCH_SCOPE = 'All open restaurants in the city; plans of one dish, or two different dishes split evenly.';

/** "Jeera Rice (Large)" -> "jeera rice": size/combo variants are the same dish for variety. */
export function baseDishName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
}

export function isDessertLike(name: string): boolean {
  return DESSERT_LIKE.test(name);
}

/**
 * The plan's preference rules for one dish at one restaurant, shared by planMeal and the
 * validators so a plan can never be applied that the planner itself would have excluded.
 * Returns the first failed rule, or null.
 */
export function preferenceProblem(
  r: Pick<PlannerRestaurant, 'cuisine' | 'travelMinutes' | 'name'>,
  d: Pick<PlannerDish, 'name' | 'spiceLevel' | 'prepMinutes'>,
  prefs: Pick<PlanRequest, 'cuisine' | 'maxSpice' | 'maxEtaMinutes'>,
): 'cuisine' | 'spice' | 'eta' | null {
  if (prefs.cuisine && !r.cuisine.toLowerCase().includes(prefs.cuisine.toLowerCase())) return 'cuisine';
  if (prefs.maxSpice !== null && prefs.maxSpice !== undefined && d.spiceLevel > prefs.maxSpice) return 'spice';
  if (prefs.maxEtaMinutes && d.prepMinutes + r.travelMinutes > prefs.maxEtaMinutes) return 'eta';
  return null;
}

export function preferenceMessage(problem: 'cuisine' | 'spice' | 'eta', r: { name: string; cuisine: string; travelMinutes: number }, d: { name: string; spiceLevel: number; prepMinutes: number }, prefs: Pick<PlanRequest, 'cuisine' | 'maxSpice' | 'maxEtaMinutes'>): string {
  if (problem === 'cuisine') return `${r.name} serves ${r.cuisine || 'other food'}, not ${prefs.cuisine}.`;
  if (problem === 'spice') return `${d.name} is spice level ${d.spiceLevel}; the plan allows at most ${prefs.maxSpice}.`;
  return `${d.name} takes about ${d.prepMinutes + r.travelMinutes} min to arrive; the plan needs it within ${prefs.maxEtaMinutes}.`;
}

/** Does this dish suit every diner? Uses the same guard as add_to_cart. */
export function suitsEveryDiner(dish: PlannerDish, diners: DinerRule[]): boolean {
  return diners.every((d) => checkDishCompliance(
    { vegType: (dish.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined, isVeg: dish.isVeg, isJain: dish.isJain,
      containsEgg: dish.containsEgg, allergens: dish.allergens },
    { diet: d.diet, allergens: d.allergens },
  ).allowed);
}

function queryTokens(q: string | null | undefined): string[] {
  return (q ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
}
function matchesQuery(d: PlannerDish, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const hay = `${d.name} ${d.tags.join(' ')}`.toLowerCase();
  return tokens.some((t) => hay.includes(t));
}

interface Candidate { r: PlannerRestaurant; lines: Array<{ d: PlannerDish; q: number }>; total: number; eta: number; key: number[]; ids: string }

function buildCandidate(r: PlannerRestaurant, lines: Array<{ d: PlannerDish; q: number }>, tokens: string[], prefer: string | null = null): Candidate {
  const total = lines.reduce((s, l) => s + l.d.priceInr * l.q, 0);
  const eta = Math.max(...lines.map((l) => l.d.prepMinutes)) + r.travelMinutes;
  const ratingSum = lines.reduce((s, l) => s + l.q * Math.round(l.d.rating * 10), 0);
  const key = [
    -lines.filter((l) => matchesQuery(l.d, tokens)).length,
    lines.some((l) => isDessertLike(l.d.name)) ? 1 : 0,
    prefer && r.id !== prefer ? 1 : 0,
    -new Set(lines.map((l) => baseDishName(l.d.name))).size,
    -ratingSum,
    eta,
    total,
  ];
  return { r, lines, total, eta, key, ids: `${r.id}|${lines.map((l) => l.d.id).sort().join(',')}` };
}

export function compareCandidates(a: Candidate, b: Candidate): number {
  for (let i = 0; i < a.key.length; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
  if (a.r.id !== b.r.id) return a.r.id < b.r.id ? -1 : 1;
  const qa = a.lines.map((l) => `${l.d.id}:${l.q}`).join(',');
  const qb = b.lines.map((l) => `${l.d.id}:${l.q}`).join(',');
  return qa < qb ? -1 : qa > qb ? 1 : 0;
}

function toProposal(c: Candidate, req: PlanRequest): PlanProposal {
  const lines: PlanLine[] = [...c.lines].sort((x, y) => (x.d.id < y.d.id ? -1 : 1)).map((l) => ({
    dish_id: l.d.id, name: l.d.name, quantity: l.q, unit_price_inr: l.d.priceInr,
    line_total_inr: l.d.priceInr * l.q, dessert_like: isDessertLike(l.d.name),
  }));
  const dessert = lines.some((l) => l.dessert_like);
  const reasons = [
    req.capInr !== null ? `₹${c.total} fits the ₹${req.capInr} cap (₹${req.capInr - c.total} left).` : `Total ₹${c.total}; no cap was set.`,
    `Every dish suits all ${req.diners.length} diner rule set${req.diners.length === 1 ? '' : 's'} (diet and allergens).`,
    `${req.portions} portion${req.portions === 1 ? '' : 's'} from one restaurant, ETA about ${c.eta} min.`,
  ];
  if (dessert) reasons.push('Includes dessert-like items: no main-course option fitted the constraints.');
  return {
    restaurant_id: c.r.id, restaurant_name: c.r.name, lines, portions: req.portions, total_inr: c.total,
    per_person_paise: Math.round((c.total * 100) / req.portions),
    remaining_inr: req.capInr !== null ? req.capInr - c.total : null,
    eta_minutes: c.eta, kind: 'portion_plan',
    meal_suitability: dessert ? 'contains_dessert_like_items' : 'no_dessert_like_items',
    reasons,
  };
}

/**
 * Fish and meat have no allergen label in the catalog, but every dish is marked veg / egg / non-veg,
 * and all fish, seafood and meat dishes are non-veg. So these names are verifiable only when the
 * shared meal is vegetarian, eggetarian or Jain (one such diner restricts every dish).
 */
const ANIMAL_ONLY = /^(?:fish|seafood|sea food|meat|chicken|mutton|beef|pork|lamb|goat)$/i;

export function unverifiableAllergens(diners: DinerRule[]): string[] {
  const meatFree = diners.some((d) => d.diet !== 'nonveg');
  return [...new Set(diners.flatMap((d) => d.allergens))]
    .filter((a) => !isCatalogCheckable(a) && !(meatFree && ANIMAL_ONLY.test(a))).sort();
}

/** Why we will not plan, without inviting anyone to drop the restriction. */
export function unverifiableMessage(names: string[]): string {
  if (names.some((n) => /^vegan$/i.test(n))) {
    const rest = names.filter((n) => !/^vegan$/i.test(n));
    const vegan = 'I can\'t confirm a vegan meal: the menu marks dishes only as veg, egg or non-veg and records seven allergens, so a vegetarian dish without a dairy or egg label is not proof it is vegan. I won\'t offer a plan I can\'t verify.';
    return rest.length ? `${vegan} ${unverifiableMessage(rest)}` : `${vegan} Does the vegan diner accept vegetarian dishes that list no dairy or egg, knowing they aren't certified vegan? If so, set that in the plan card; if not, I can't plan this meal.`;
  }
  const quoted = names.map((n) => `"${n}"`).join(', ');
  const base = `I can't check ${quoted} against the menu: dishes only record dairy, gluten, soy, peanut, tree nut, egg and shellfish, and a dish with no label is not proof it is free of ${names.length === 1 ? 'it' : 'them'}, so I won't offer a plan I can't verify.`;
  if (names.every((n) => ANIMAL_ONLY.test(n))) {
    return `${base} Vegetarian dishes are marked, so a vegetarian meal reliably leaves out fish, seafood and meat. Would a vegetarian meal work for everyone? If so, set Vegetarian in the plan card.`;
  }
  return `${base} Is it one of those seven? If not, I can't verify a safe meal for it here.`;
}

export function validateRequest(req: PlanRequest): string | null {
  if (!Number.isInteger(req.portions) || req.portions < 1 || req.portions > MAX_PORTIONS) return `Portions must be a whole number from 1 to ${MAX_PORTIONS}.`;
  if (req.capInr !== null && (!Number.isInteger(req.capInr) || req.capInr < 1 || req.capInr > 1_000_000)) return 'The cap must be a whole number of rupees.';
  if (req.diners.length < 1 || req.diners.length > MAX_PORTIONS) return 'At least one diner rule set is needed.';
  return null;
}

/** Plan over an already-loaded city catalog. Deterministic for identical inputs. */
export function planMeal(req: PlanRequest, catalog: PlannerRestaurant[], cityLabel: string): PlanResult {
  const base = { scope: SEARCH_SCOPE, policy: SHARED_MEAL_POLICY };
  const invalid = validateRequest(req);
  const stats = { restaurants_considered: 0, eligible_dishes: 0, candidates_evaluated: 0 };
  const fail = (infeasible: Infeasible): PlanResult => ({ ok: false, primary: null, alternatives: [], infeasible, ...base, stats });
  if (invalid) return fail({ code: 'invalid_request', message: invalid });
  const unknown = unverifiableAllergens(req.diners);
  if (unknown.length) return fail({ code: 'unverifiable_allergen', message: unverifiableMessage(unknown), allergens: unknown });
  if (catalog.length === 0) return fail({ code: 'city_not_served', message: `No restaurants deliver in ${cityLabel}.` });

  const open = catalog.filter((r) => r.isOpen && (!req.cuisine || r.cuisine.toLowerCase().includes(req.cuisine.toLowerCase())));
  // (cuisine is also re-checked per dish by preferenceProblem, identically)
  if (open.length === 0) {
    return fail({ code: 'no_open_restaurant', message: req.cuisine ? `No open ${req.cuisine} restaurant in ${cityLabel} right now.` : `No restaurant in ${cityLabel} is open right now.` });
  }
  stats.restaurants_considered = open.length;

  const removed = { unavailable: 0, diet_or_allergen: 0, too_spicy: 0, too_slow: 0 };
  const eligible = new Map<PlannerRestaurant, PlannerDish[]>();
  for (const r of open) {
    const ok: PlannerDish[] = [];
    for (const d of r.dishes) {
      if (!d.isAvailable) { removed.unavailable += 1; continue; }
      if (!suitsEveryDiner(d, req.diners)) { removed.diet_or_allergen += 1; continue; }
      const pref = preferenceProblem(r, d, req);
      if (pref === 'spice') { removed.too_spicy += 1; continue; }
      if (pref === 'eta') { removed.too_slow += 1; continue; }
      if (pref === 'cuisine') continue;
      ok.push(d);
    }
    if (ok.length) eligible.set(r, [...ok].sort((a, b) => (a.id < b.id ? -1 : 1)));
    stats.eligible_dishes += ok.length;
  }
  if (eligible.size === 0) {
    return fail({ code: 'no_eligible_dish', message: `No open restaurant in ${cityLabel} has a dish that suits every diner under these filters.`, removed });
  }

  const tokens = queryTokens(req.query);
  const prefer = req.preferRestaurantId ?? null;
  const P = req.portions;
  const cap = req.capInr;
  const feasible: Candidate[] = [];
  let cheapest: Candidate | null = null;
  const consider = (c: Candidate) => {
    stats.candidates_evaluated += 1;
    if (!cheapest || c.total < cheapest.total || (c.total === cheapest.total && compareCandidates(c, cheapest) < 0)) cheapest = c;
    if (cap === null || c.total <= cap) feasible.push(c);
  };

  for (const [r, ds] of eligible) {
    for (const d of ds) consider(buildCandidate(r, [{ d, q: P }], tokens, prefer));
    if (P < 2) continue;
    const hi = Math.ceil(P / 2);
    const lo = P - hi;
    for (let i = 0; i < ds.length; i += 1) {
      for (let j = i + 1; j < ds.length; j += 1) {
        // Size variants of one dish ("Jeera Rice" + "Jeera Rice (Large)") are not two choices.
        if (baseDishName(ds[i].name) === baseDishName(ds[j].name)) continue;
        // Prune: the cheaper orientation is a lower bound for this pair.
        const minPair = Math.min(ds[i].priceInr * hi + ds[j].priceInr * lo, ds[i].priceInr * lo + ds[j].priceInr * hi);
        if (cap !== null && minPair > cap) { stats.candidates_evaluated += 1; continue; }
        consider(buildCandidate(r, [{ d: ds[i], q: hi }, { d: ds[j], q: lo }], tokens, prefer));
        if (hi !== lo) consider(buildCandidate(r, [{ d: ds[i], q: lo }, { d: ds[j], q: hi }], tokens, prefer));
      }
    }
  }

  if (feasible.length === 0) {
    // Single-dish plans are always enumerated, so `cheapest` is the global lower bound.
    const c = cheapest as unknown as Candidate;
    const proposal = toProposal(c, req);
    return fail({
      code: 'over_budget_proven',
      message: `No ${P}-portion plan fits ₹${cap}: the cheapest dish that suits everyone makes ₹${c.total}, ₹${c.total - (cap ?? 0)} over.`,
      cheapest: proposal,
      gap_inr: c.total - (cap ?? 0),
    });
  }

  feasible.sort(compareCandidates);
  const primary = feasible[0];
  const alternatives: PlanResult['alternatives'] = [];
  const used = new Set([primary.ids]);
  // Alternatives never trade meal suitability for price or speed (no "four desserts" dinner).
  const comparable = feasible.filter((c) => c.key[1] <= primary.key[1]);
  const lower = comparable.filter((c) => c.total < primary.total)
    .sort((a, b) => a.total - b.total || compareCandidates(a, b))[0];
  if (lower) { alternatives.push({ label: 'lower_cost', proposal: toProposal(lower, req) }); used.add(lower.ids); }
  const earlier = comparable.filter((c) => c.eta < primary.eta && !used.has(c.ids))
    .sort((a, b) => a.eta - b.eta || compareCandidates(a, b))[0];
  if (earlier) alternatives.push({ label: 'earlier_arrival', proposal: toProposal(earlier, req) });

  return { ok: true, primary: toProposal(primary, req), alternatives, infeasible: null, ...base, stats };
}

export interface PlanCheck { ok: boolean; problems: string[]; total_inr: number }

/**
 * Independent validator for a concrete plan against the current catalog. Used before applying a
 * plan to a cart (UI totals are display only) and by tests on fixed fixtures.
 */
export function validatePlanLines(
  req: PlanRequest,
  catalog: PlannerRestaurant[],
  restaurantId: string,
  lines: Array<{ dish_id: string; quantity: number }>,
): PlanCheck {
  const problems: string[] = [];
  const r = catalog.find((x) => x.id === restaurantId);
  if (!r) return { ok: false, problems: [`Restaurant ${restaurantId} is not in this city's catalog.`], total_inr: 0 };
  const unknown = unverifiableAllergens(req.diners);
  if (unknown.length) problems.push(unverifiableMessage(unknown));
  if (!r.isOpen) problems.push(`${r.name} is closed now.`);
  if (lines.length === 0) problems.push('The plan has no dishes.');
  const seen = new Set<string>();
  let total = 0;
  let portions = 0;
  for (const l of lines) {
    const d = r.dishes.find((x) => x.id === l.dish_id);
    if (!d) { problems.push(`${l.dish_id} is not on ${r.name}'s menu (one restaurant per plan).`); continue; }
    if (seen.has(d.id)) problems.push(`${d.id} appears twice.`);
    seen.add(d.id);
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > MAX_LINE_QTY) problems.push(`${d.name}: quantity must be 1–${MAX_LINE_QTY}.`);
    if (!d.isAvailable) problems.push(`${d.name} is unavailable.`);
    if (!suitsEveryDiner(d, req.diners)) problems.push(`${d.name} does not suit every diner.`);
    const pref = preferenceProblem(r, d, req);
    if (pref) problems.push(preferenceMessage(pref, r, d, req));
    total += d.priceInr * l.quantity;
    portions += l.quantity;
  }
  if (portions !== req.portions) problems.push(`The plan has ${portions} portions; ${req.portions} were requested.`);
  if (req.capInr !== null && total > req.capInr) problems.push(`₹${total} is over the ₹${req.capInr} cap.`);
  return { ok: problems.length === 0, problems, total_inr: total };
}
