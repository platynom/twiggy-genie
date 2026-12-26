/**
 * What: Restrictions a meal plan (or group) attaches to a user's cart, and their enforcement.
 * Why: An applied plan promised "every dish suits every diner, total within ₹X". A later ordinary
 *      edit from any client (Genie, Claude, Cursor) must not quietly break that promise, so the
 *      same checks run inside add_to_cart, preview_order and place_order transactions.
 *      Existing error codes are reused (DIET_VIOLATION, ALLERGEN_VIOLATION, BUDGET_EXCEEDED,
 *      CART_MODIFIED) so MCP error semantics are unchanged.
 * Called by: src/domain/cart.ts, preview.ts, order.ts, src/app/api/plan/*.
 */
import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { cartConstraints, cartItems, dishes, orderPreviews, restaurants } from '@/db/schema';
import { preferenceMessage, preferenceProblem } from './planner';
import { travelMinutesFor } from './planner-catalog';
import { sanitizeDisplayName } from './sanitizer';
import { DomainError } from './errors';
import { checkDishCompliance } from './guards';
import type { DomainContext } from './types';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface DinerRule { diet: Diet; allergens: string[] }
export type CartConstraintsRow = typeof cartConstraints.$inferSelect;

export interface DishFacts {
  name: string;
  vegType: string | null;
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
  allergens: string[] | null;
}

export async function loadCartConstraints(db: DomainContext['db'], userId: string): Promise<CartConstraintsRow | null> {
  const [row] = await db.select().from(cartConstraints).where(eq(cartConstraints.userId, userId)).limit(1);
  return row ?? null;
}

/** Stable digest of the constraints a preview was made under ('none' when no plan is attached). */
export function constraintDigest(row: CartConstraintsRow | null): string {
  if (!row) return 'none';
  const canonical = JSON.stringify({
    s: row.source, g: row.groupId ?? null, p: row.portions ?? null, c: row.capInr ?? null, r: row.revision,
    pref: [row.cuisine ?? null, row.maxSpice ?? null, row.maxEtaMinutes ?? null],
    d: row.diners.map((d) => ({ diet: d.diet, a: [...d.allergens].sort() }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32);
}

export function planLabel(row: CartConstraintsRow): string {
  // Portions are the headcount; diner rules are dietary rule sets (several people can share one).
  const rules = row.diners.length === 1 ? '1 diet rule' : `${row.diners.length} diet rules`;
  const who = row.portions !== null ? `${row.portions} ${row.portions === 1 ? 'portion' : 'portions'}, ${rules}` : rules;
  return row.source === 'group' ? `group order (${who})` : `meal plan (${who}${row.capInr !== null ? `, ₹${row.capInr} cap` : ''})`;
}

/** An imported group cart is frozen against ordinary edits from any client (REST or MCP). */
export function assertGroupCartUnlocked(row: CartConstraintsRow | null): void {
  if (row?.source !== 'group') return;
  throw new DomainError(
    'GROUP_CART_LOCKED',
    'This cart holds an imported group order and is locked against edits.',
    'Tell the user this is a group order: preview_order can review it as is. To change it, the host reopens the group on the Twiggy web page; to drop it, the host abandons the group there.',
    409,
  );
}

/** Throws when the dish does not suit every diner in the attached plan. */
export function assertDishMeetsConstraints(row: CartConstraintsRow | null, dish: DishFacts): void {
  if (!row) return;
  for (const diner of row.diners) {
    const c = checkDishCompliance(
      { vegType: (dish.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined, isVeg: dish.isVeg, isJain: dish.isJain,
        containsEgg: dish.containsEgg, allergens: dish.allergens },
      { diet: diner.diet as Diet, allergens: diner.allergens },
    );
    if (!c.allowed) {
      throw new DomainError(
        !c.allergen_ok ? (c.blocked_reasons.includes('allergen data unavailable') ? 'ALLERGEN_DATA_UNAVAILABLE' : 'ALLERGEN_VIOLATION') : 'DIET_VIOLATION',
        `"${dish.name}" is blocked by the ${planLabel(row)} attached to this cart: it must suit every diner (${c.blocked_reasons.join('; ')}). Nothing was changed.`,
        'Pick a dish that suits every diner in the plan, or ask the user whether to leave the meal plan on the Twiggy web page first.',
        422,
      );
    }
  }
}

export function assertTotalWithinConstraints(row: CartConstraintsRow | null, totalInr: number): void {
  if (!row || row.capInr === null) return;
  if (totalInr > row.capInr) {
    throw new DomainError(
      'BUDGET_EXCEEDED',
      `This would make the total ₹${totalInr}, over the ₹${row.capInr} cap of the ${planLabel(row)} attached to this cart. Nothing was changed.`,
      `Tell the user the total and the ₹${row.capInr} plan cap; offer a cheaper dish or fewer portions. Do not change the cart until they answer.`,
      422,
    );
  }
}

/** Re-checks every current cart line and the total against the attached constraints. */
export async function assertCartMeetsConstraints(
  ctx: DomainContext, row: CartConstraintsRow | null, opts?: { skipTotal?: boolean },
): Promise<void> {
  if (!row) return;
  const lines = await ctx.db
    .select({ item: cartItems, dish: dishes, restaurant: restaurants })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, ctx.userId));
  const prefs = { cuisine: row.cuisine ?? null, maxSpice: row.maxSpice ?? null, maxEtaMinutes: row.maxEtaMinutes ?? null };
  for (const { dish, restaurant } of lines) {
    assertDishMeetsConstraints(row, {
      name: dish.name, vegType: dish.vegType, isVeg: dish.isVeg, isJain: dish.isJain,
      containsEgg: dish.containsEgg, allergens: dish.allergens,
    });
    // The plan's cuisine / spice / arrival limits stay attached exactly like its diet rules.
    const r = { name: sanitizeDisplayName(restaurant.name).clean_name, cuisine: (restaurant.cuisines ?? []).join(', '), travelMinutes: travelMinutesFor(ctx.profile, restaurant) };
    const d = { name: sanitizeDisplayName(dish.name).clean_name, spiceLevel: dish.spiceLevel, prepMinutes: dish.prepMinutes };
    const problem = preferenceProblem(r, d, prefs);
    if (problem) {
      throw new DomainError('PLAN_PREFERENCE_VIOLATION',
        `This does not fit the ${planLabel(row)} attached to this cart: ${preferenceMessage(problem, r, d, prefs)} Nothing was changed.`,
        'Pick a dish that fits the plan, or ask the user whether to leave the meal plan on the Twiggy web page first.', 422);
    }
  }
  // addToCart passes skipTotal: it checks the plan cap together with the order limit (strictest binds).
  if (!opts?.skipTotal) assertTotalWithinConstraints(row, lines.reduce((s, l) => s + l.item.quantity * l.item.unitPriceInr, 0));
}

/** Marker stored in order_previews.constraint_digest for approvals retired by a plan transition. */
export const RETIRED_DIGEST = 'retired';

/**
 * Every plan/group transition (attach, replace, leave, import, abandon) ends all of this user's
 * outstanding approvals in the same transaction. A retired preview can never match a current
 * digest, so place_order answers CART_MODIFIED; used and expired previews keep their own errors.
 * This holds even when identical lines and rules are re-applied or the cart returns to "no plan".
 */
export async function retireOutstandingPreviews(ctx: DomainContext): Promise<void> {
  await ctx.db.update(orderPreviews).set({ constraintDigest: RETIRED_DIGEST })
    .where(and(eq(orderPreviews.userId, ctx.userId), isNull(orderPreviews.usedAt)));
}

/** Insert or replace this user's constraints; the revision always moves forward. */
export async function setCartConstraints(
  ctx: DomainContext,
  spec: {
    source: 'plan' | 'group'; groupId?: string | null; portions: number | null; capInr: number | null; diners: DinerRule[];
    cuisine?: string | null; maxSpice?: number | null; maxEtaMinutes?: number | null;
  },
): Promise<CartConstraintsRow> {
  const now = ctx.now ?? new Date();
  const prev = await loadCartConstraints(ctx.db, ctx.userId);
  const values = {
    userId: ctx.userId, source: spec.source, groupId: spec.groupId ?? null, portions: spec.portions,
    capInr: spec.capInr, diners: spec.diners, revision: (prev?.revision ?? 0) + 1, updatedAt: now,
    cuisine: spec.cuisine ?? null, maxSpice: spec.maxSpice ?? null, maxEtaMinutes: spec.maxEtaMinutes ?? null,
  };
  await retireOutstandingPreviews(ctx);
  const [row] = await ctx.db.insert(cartConstraints).values({ ...values, createdAt: now })
    .onConflictDoUpdate({ target: cartConstraints.userId, set: values }).returning();
  return row;
}

export async function clearCartConstraints(ctx: DomainContext): Promise<boolean> {
  await retireOutstandingPreviews(ctx);
  const removed = await ctx.db.delete(cartConstraints).where(eq(cartConstraints.userId, ctx.userId))
    .returning({ id: cartConstraints.userId });
  return removed.length > 0;
}
