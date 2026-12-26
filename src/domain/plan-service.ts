/**
 * What: Propose / apply / leave a meal plan for the signed-in user (web actions, not MCP tools).
 * Why: Planning is read-only. Applying re-derives the diners from the CURRENT profile, re-reads the
 *      catalog, re-validates the exact lines and checks the cart has not changed since review, then
 *      writes all lines and the plan constraints in ONE locked transaction (all or nothing). It never
 *      creates an order; checkout still goes through preview_order + place_order over MCP.
 * Called by: src/app/api/plan/*, src/app/api/chat/route.ts, tests/domain/plan-service.test.ts.
 */
import { eq } from 'drizzle-orm';
import { cartItems, carts } from '@/db/schema';
import { currentCartVersion, viewCart, withCartTransaction, type CartView } from './cart';
import {
  assertCartMeetsConstraints, clearCartConstraints, loadCartConstraints, planLabel, setCartConstraints,
  type CartConstraintsRow, type Diet, type DinerRule,
} from './cart-constraints';
import { DomainError } from './errors';
import { assertWithinHardLimits, loadHardLimits } from './spend-limit';
import { MAX_LINE_QTY, planMeal, validatePlanLines, type PlanRequest, type PlanResult } from './planner';
import { loadPlanningCatalog } from './planner-catalog';
import { getNow, type DomainContext } from './types';

export interface PlanInput {
  portions: number;
  cap_inr: number | null;
  city?: string | null;
  extra_diners: Array<{ diet: Diet; allergens: string[] }>;
  cuisine?: string | null;
  max_spice?: number | null;
  max_eta_minutes?: number | null;
  query?: string | null;
}

/** Thrown for conflicts the user must resolve; `details` is returned alongside the error. */
export class PlanConflictError extends DomainError {
  constructor(code: string, message: string, nextStep: string, readonly details: Record<string, unknown>) {
    super(code, message, nextStep, 409);
  }
}

/** Diners = the owner's current profile rules + each restricted diner mentioned. */
export function buildPlanRequest(profile: DomainContext['profile'], input: PlanInput): PlanRequest {
  const diners: DinerRule[] = [
    { diet: profile.diet as Diet, allergens: [...profile.allergens] },
    ...input.extra_diners.map((d) => ({ diet: d.diet, allergens: [...d.allergens] })),
  ];
  return {
    portions: input.portions,
    capInr: input.cap_inr,
    diners,
    cuisine: input.cuisine ?? null,
    maxSpice: input.max_spice ?? null,
    maxEtaMinutes: input.max_eta_minutes ?? null,
    query: input.query ?? null,
  };
}

export interface ProposeResponse {
  city: string;
  request: PlanInput;
  diner_count_with_rules: number;
  result: PlanResult;
  current_cart: CartView;
  cart_version: string;
  attached_plan: AttachedPlanView | null;
}

export interface AttachedPlanView {
  source: string;
  group_id: string | null;
  label: string;
  portions: number | null;
  cap_inr: number | null;
  diner_rule_sets: number;
  revision: number;
}

export function attachedView(row: CartConstraintsRow | null): AttachedPlanView | null {
  if (!row) return null;
  return { source: row.source, group_id: row.groupId ?? null, label: planLabel(row), portions: row.portions, cap_inr: row.capInr, diner_rule_sets: row.diners.length, revision: row.revision };
}

export async function proposePlan(ctx: DomainContext, input: PlanInput): Promise<ProposeResponse> {
  const city = input.city?.trim() || ctx.profile.city;
  const req = buildPlanRequest(ctx.profile, input);
  const catalog = await loadPlanningCatalog(ctx, city);
  const result = planMeal(req, catalog, city);
  const cart = await viewCart(ctx);
  return {
    city, request: input, diner_count_with_rules: req.diners.length, result,
    current_cart: cart, cart_version: await currentCartVersion(ctx, cart),
    attached_plan: attachedView(await loadCartConstraints(ctx.db, ctx.userId)),
  };
}

export interface ApplyInput {
  plan: PlanInput;
  restaurant_id: string;
  lines: Array<{ dish_id: string; quantity: number }>;
  expected_cart_version: string;
  on_conflict?: 'replace' | 'keep';
  /** The total the user reviewed. If the fresh catalog gives a different total, review again. */
  expected_total_inr?: number;
}

export interface ApplyResponse {
  cart: CartView;
  cart_version: string;
  attached_plan: AttachedPlanView;
  changes: Array<{ dish_id: string; name: string; before: number; after: number }>;
  removed: Array<{ dish_id: string; name: string; quantity: number }>;
}

export async function applyPlan(ctx: DomainContext, input: ApplyInput): Promise<ApplyResponse> {
  return withCartTransaction(ctx, async (locked) => {
    const before = await viewCart(locked);
    const existing = await loadCartConstraints(locked.db, locked.userId);
    if (existing?.source === 'group') {
      throw new DomainError('GROUP_CART_LOCKED', 'This cart holds an imported group order.',
        'Finish, reopen or abandon the group on its page before applying a separate meal plan.', 409);
    }
    const beforeVersion = await currentCartVersion(locked, before);
    if (beforeVersion !== input.expected_cart_version) {
      throw new PlanConflictError('CART_CHANGED', 'Your cart changed since you reviewed this plan.',
        'Review the changes again before applying.', { current_cart: before, cart_version: beforeVersion });
    }

    // Re-derive everything on the server: current profile, fresh catalog, exact lines.
    const city = input.plan.city?.trim() || locked.profile.city;
    const req = buildPlanRequest(locked.profile, input.plan);
    const catalog = await loadPlanningCatalog(locked, city);
    const check = validatePlanLines(req, catalog, input.restaurant_id, input.lines);
    if (!check.ok) {
      throw new PlanConflictError('PLAN_INVALID', `This plan is no longer valid: ${check.problems.join(' ')}`,
        'Find a new plan and review it again.', { problems: check.problems });
    }

    if (input.expected_total_inr !== undefined && input.expected_total_inr !== check.total_inr) {
      throw new PlanConflictError('PLAN_CHANGED', `Prices changed since you reviewed this plan: it now totals ₹${check.total_inr}, not ₹${input.expected_total_inr}.`,
        'Review the plan again before applying.', { reviewed_total_inr: input.expected_total_inr, current_total_inr: check.total_inr });
    }
    const keep = input.on_conflict === 'keep';
    if (before.items.length > 0) {
      if (!input.on_conflict) {
        throw new PlanConflictError('CART_CONFLICT', 'Your cart already has items.',
          'Choose whether to replace the cart with this plan or keep the current items (same restaurant only).',
          { current_cart: before, cart_version: beforeVersion });
      }
      if (keep && before.restaurant_id !== input.restaurant_id) {
        throw new PlanConflictError('DIFFERENT_RESTAURANT_IN_CART', `Your cart is from ${before.restaurant_name}; this plan is from another restaurant.`,
          'A cart holds one restaurant. Replace the cart, or keep it and skip this plan.', { current_cart: before });
      }
    }

    const restaurant = catalog.find((r) => r.id === input.restaurant_id)!;
    const now = getNow(locked);
    if (!keep) await locked.db.delete(carts).where(eq(carts.userId, locked.userId));
    await locked.db.insert(carts).values({ userId: locked.userId, restaurantId: restaurant.id, updatedAt: now })
      .onConflictDoUpdate({ target: carts.userId, set: { restaurantId: restaurant.id, updatedAt: now } });
    const prevQty = new Map(keep ? before.items.map((i) => [i.dish_id, i.quantity]) : []);
    for (const line of input.lines) {
      const dish = restaurant.dishes.find((d) => d.id === line.dish_id)!;
      const qty = (prevQty.get(dish.id) ?? 0) + line.quantity;
      if (qty > MAX_LINE_QTY) {
        throw new DomainError('QUANTITY_LIMIT', `That would make ${qty} × "${dish.name}"; the maximum is ${MAX_LINE_QTY}.`,
          'Replace the cart instead, or lower the quantity.', 400);
      }
      await locked.db.insert(cartItems).values({ userId: locked.userId, dishId: dish.id, quantity: qty, unitPriceInr: dish.priceInr })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity: qty, unitPriceInr: dish.priceInr } });
    }

    const constraints = await setCartConstraints(locked, {
      source: 'plan', portions: req.portions, capInr: req.capInr, diners: req.diners,
      cuisine: req.cuisine ?? null, maxSpice: req.maxSpice ?? null, maxEtaMinutes: req.maxEtaMinutes ?? null,
    });
    // Kept lines must also suit every diner and fit the cap; otherwise everything rolls back.
    await assertCartMeetsConstraints(locked, constraints);

    const after = await viewCart(locked);
    // A stated order limit stays in force under a plan: the strictest of the two binds.
    assertWithinHardLimits(after.total_inr, await loadHardLimits(locked), 'Applying this plan', { changed: "Your cart hasn't been changed." });
    const names = new Map([...before.items, ...after.items].map((i) => [i.dish_id, i.dish_name]));
    const ids = new Set([...before.items, ...after.items].map((i) => i.dish_id));
    const beforeQty = new Map(before.items.map((i) => [i.dish_id, i.quantity]));
    const afterQty = new Map(after.items.map((i) => [i.dish_id, i.quantity]));
    const changes = [...ids].sort().map((id) => ({ dish_id: id, name: names.get(id) ?? id, before: beforeQty.get(id) ?? 0, after: afterQty.get(id) ?? 0 }))
      .filter((c) => c.before !== c.after);
    return {
      cart: after, cart_version: await currentCartVersion(locked, after), attached_plan: attachedView(constraints)!,
      changes, removed: changes.filter((c) => c.after === 0).map((c) => ({ dish_id: c.dish_id, name: c.name, quantity: c.before })),
    };
  });
}

/** Explicit "leave meal plan": removes the restrictions; the cart itself is kept. */
export async function leavePlan(ctx: DomainContext): Promise<{ left: boolean }> {
  return withCartTransaction(ctx, async (locked) => {
    const existing = await loadCartConstraints(locked.db, locked.userId);
    if (existing?.source === 'group') {
      throw new DomainError('GROUP_CART_LOCKED', 'This cart holds an imported group order.',
        'Use the group page to reopen or abandon the group.', 409);
    }
    return { left: await clearCartConstraints(locked) };
  });
}
