/**
 * What: Per-user single-restaurant cart operations and SHA-256 cart-hash calculator.
 * Why: Re-checks diet, allergens, availability, and open status on every write.
 * Called by: src/mcp/server.ts, src/app/api/cart/*, src/domain/preview.ts, src/domain/order.ts.
 */

import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { cartItems, carts, dishes, profiles, restaurants } from '@/db/schema';
import { collectHardLimits, loadSpendLimit, assertWithinHardLimits } from './spend-limit';
import { assertCartMeetsConstraints, assertGroupCartUnlocked, constraintDigest, loadCartConstraints } from './cart-constraints';
import { DomainError } from './errors';
import { isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDisplayName } from './sanitizer';
import {
  getNow,
  type DomainContext,
} from './types';

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price_inr: number;
  line_total_inr: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  is_open: boolean | null;
  items: CartItemView[];
  subtotal_inr: number;
  total_inr: number;
  item_count: number;
}

export function computeCartHash(
  items: Array<{ dishId: string; quantity: number; unitPriceInr: number }>,
): string {
  const canonical = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPriceInr}`)
    .join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Opaque version of a cart (restaurant + lines + prices). Equal carts give equal versions,
 * so a client can poll cheaply with If-None-Match. REST only; not part of the MCP output.
 */
export function cartVersion(cart: CartView, constraintDigest?: string | null): string {
  const lines = cart.items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity, unitPriceInr: i.unit_price_inr }));
  const base = `${cart.restaurant_id ?? 'empty'}.${computeCartHash(lines).slice(0, 16)}`;
  // Attaching or leaving a plan changes the version even when every line is identical.
  return constraintDigest && constraintDigest !== 'none' ? `${base}.c${constraintDigest.slice(0, 10)}` : base;
}

/** Version of the cart as the web app sees it: lines plus any attached plan/group rules. */
export async function currentCartVersion(ctx: DomainContext, cart: CartView): Promise<string> {
  const [row, limit] = await Promise.all([loadCartConstraints(ctx.db, ctx.userId), loadSpendLimit(ctx.db, ctx.userId)]);
  const version = cartVersion(cart, row ? constraintDigest(row) : null);
  // A changed order limit is a cart change for other tabs and clients (their meter must update).
  return limit ? `${version}.l${limit.maxTotalInr}` : version;
}

export async function viewCart(ctx: DomainContext): Promise<CartView> {
  const cartRows = await ctx.db
    .select({ cart: carts, restaurant: restaurants })
    .from(carts)
    .innerJoin(restaurants, eq(carts.restaurantId, restaurants.id))
    .where(eq(carts.userId, ctx.userId))
    .limit(1);

  if (cartRows.length === 0) {
    return {
      restaurant_id: null,
      restaurant_name: null,
      is_open: null,
      items: [],
      subtotal_inr: 0,
      total_inr: 0,
      item_count: 0,
    };
  }

  const { restaurant } = cartRows[0];
  const rows = await ctx.db
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, ctx.userId));

  const items: CartItemView[] = rows
    .map((r) => ({
      dish_id: r.item.dishId,
      dish_name: sanitizeDisplayName(r.dish.name).clean_name,
      quantity: r.item.quantity,
      unit_price_inr: r.item.unitPriceInr,
      line_total_inr: r.item.quantity * r.item.unitPriceInr,
    }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));

  const subtotal = items.reduce((s, i) => s + i.line_total_inr, 0);
  const openStatus = isRestaurantOpen(restaurant, getNow(ctx));

  return {
    restaurant_id: restaurant.id,
    restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
    is_open: openStatus.is_open,
    items,
    subtotal_inr: subtotal,
    total_inr: subtotal,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
  };
}

// Lock a stable row even when this user has no cart yet. Concurrent edits and
// checkout then observe the latest committed cart and dietary profile together.
export async function withCartTransaction<T>(
  ctx: DomainContext,
  work: (locked: DomainContext) => Promise<T>,
): Promise<T> {
  return ctx.db.transaction(async (db) => {
    const [profile] = await db.select().from(profiles)
      .where(eq(profiles.userId, ctx.userId)).for('update');
    if (!profile) {
      throw new DomainError('PROFILE_NOT_FOUND', 'Profile missing.', 'Set up a profile before ordering.', 404);
    }
    return work({ ...ctx, db, profile: { ...profile, diet: profile.diet as DomainContext['profile']['diet'] } });
  });
}

export async function clearCart(ctx: DomainContext): Promise<void> {
  await withCartTransaction(ctx, async ({ db }) => {
    assertGroupCartUnlocked(await loadCartConstraints(db, ctx.userId));
    await db.delete(carts).where(eq(carts.userId, ctx.userId));
  });
}

export interface AddToCartInput {
  dish_id: string;
  quantity: number;
  replace_cart?: boolean;
  replace_dish_id?: string;
  /** When 'set', quantity replaces the current item qty (0 removes). Defaults to 'set'. */
  mode?: 'set' | 'increment';
  /** Optional user-stated spending cap. The edit is rolled back if the resulting total would exceed it. */
  max_total_inr?: number;
}

/** Throws BUDGET_EXCEEDED when a user-stated cap is set and the total is over it. */
export function assertWithinSpendCap(totalInr: number, maxTotalInr: number | undefined, what: string): void {
  if (maxTotalInr === undefined || maxTotalInr === null) return;
  if (totalInr > maxTotalInr) {
    throw new DomainError(
      'BUDGET_EXCEEDED',
      `${what} would make the order total ₹${totalInr}, over the user's limit of ₹${maxTotalInr}. Nothing was changed.`,
      `Tell the user the total and their ₹${maxTotalInr} limit, and ask whether to pick a cheaper dish, reduce the quantity, or raise the limit. Do not change the cart until they answer.`,
      422,
    );
  }
}

export async function addToCart(
  ctx: DomainContext,
  input: AddToCartInput,
): Promise<CartView> {
  return withCartTransaction(ctx, async (locked) => {
    const constraints = await loadCartConstraints(locked.db, locked.userId);
    assertGroupCartUnlocked(constraints); // ordinary carts and meal plans are unaffected
    const before = await viewCart(locked);
    const cart = await updateCart(locked, input);
    // Throwing inside the transaction rolls the edit back, so the cart is preserved.
    // An attached meal plan keeps its every-diner restrictions and cap across ordinary edits.
    // Removals (quantity 0) are always allowed; the remaining lines already met the plan.
    if (input.quantity > 0) await assertCartMeetsConstraints(locked, constraints, { skipTotal: true });
    // Checked after the plan's diet/preference rules so their error codes keep precedence.
    // The stored order limit and any plan/group cap bind every client (web buttons, REST, Genie,
    // MCP). A change that does not raise the total is always allowed, so an over-limit cart can be
    // reduced; one that raises it past the strictest limit is rolled back.
    const limits = collectHardLimits(await loadSpendLimit(locked.db, locked.userId), constraints, input.max_total_inr);
    assertWithinHardLimits(cart.total_inr, limits, 'This change', { previousTotalInr: before.total_inr, changed: "Your cart hasn't been changed." });
    return cart;
  });
}

async function updateCart(ctx: DomainContext, input: AddToCartInput): Promise<CartView> {
  const dishRows = await ctx.db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, input.dish_id))
    .limit(1);

  if (dishRows.length === 0) {
    throw new DomainError(
      'DISH_NOT_FOUND',
      `Dish "${input.dish_id}" was not found.`,
      'Call get_menu for the restaurant to get a valid dish_id.',
      404,
    );
  }

  const { dish, restaurant } = dishRows[0];

  if (input.replace_dish_id && (input.quantity === 0 || input.replace_cart || input.replace_dish_id === dish.id)) {
    throw new DomainError('INVALID_SWAP', 'A swap needs two different dishes in one cart.',
      'Use a positive quantity and omit replace_cart.', 400);
  }

  // Handle removal (quantity === 0) before open/compliance blocking so users can always remove items.
  if (input.quantity === 0) {
    await ctx.db
      .delete(cartItems)
      .where(and(eq(cartItems.userId, ctx.userId), eq(cartItems.dishId, dish.id)));
    const remaining = await ctx.db
      .select({ dishId: cartItems.dishId })
      .from(cartItems)
      .where(eq(cartItems.userId, ctx.userId));
    if (remaining.length === 0) {
      await ctx.db.delete(carts).where(eq(carts.userId, ctx.userId));
    }
    return viewCart(ctx);
  }

  if (input.quantity < 0 || !Number.isInteger(input.quantity) || input.quantity > 50) {
    throw new DomainError(
      'INVALID_QUANTITY',
      `Quantity must be an integer between 0 and 50 (received ${input.quantity}).`,
      'Pass a positive integer quantity (or 0 to remove the item from the cart).',
      400,
    );
  }

  if (!dish.isAvailable) {
    throw new DomainError(
      'DISH_UNAVAILABLE',
      `"${dish.name}" is currently unavailable.`,
      'Choose another allowed dish from get_menu.',
      409,
    );
  }

  const openStatus = isRestaurantOpen(restaurant, getNow(ctx));
  if (!openStatus.is_open) {
    throw new DomainError(
      'RESTAURANT_CLOSED',
      `"${restaurant.name}" is currently closed (next open: ${openStatus.next_open_time ?? 'later'}).`,
      'Call search_restaurants and pick a restaurant with is_open: true.',
      409,
    );
  }

  // Re-check diet + allergen guardrails server-side on EVERY add/update.
  const compliance = checkDishCompliance(
    {
      vegType: (dish.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined,
      isVeg: dish.isVeg,
      isJain: dish.isJain,
      containsEgg: dish.containsEgg,
      allergens: dish.allergens,
    },
    ctx.profile,
  );

  if (!compliance.allowed) {
    const code = !compliance.allergen_ok
      ? compliance.blocked_reasons.includes('allergen data unavailable')
        ? 'ALLERGEN_DATA_UNAVAILABLE'
        : 'ALLERGEN_VIOLATION'
      : 'DIET_VIOLATION';
    throw new DomainError(
      code,
      `Blocked "${dish.name}" for safety: ${compliance.blocked_reasons.join('; ')}.`,
      'Pick a dish with allowed_for_you: true from get_menu.',
      422,
    );
  }

  // Single-restaurant cart enforcement.
  const existingCart = await ctx.db
    .select()
    .from(carts)
    .where(eq(carts.userId, ctx.userId))
    .limit(1);

  if (existingCart.length > 0 && existingCart[0].restaurantId !== restaurant.id) {
    if (!input.replace_cart) {
      throw new DomainError(
        'DIFFERENT_RESTAURANT_IN_CART',
        `Your cart currently contains items from restaurant "${existingCart[0].restaurantId}". Cannot mix items from "${restaurant.id}" (${restaurant.name}).`,
        'Ask the user if they want to clear the existing cart, then retry add_to_cart with replace_cart: true.',
        409,
      );
    }
    await ctx.db.delete(carts).where(eq(carts.userId, ctx.userId));
  }

  await ctx.db
    .insert(carts)
    .values({
      userId: ctx.userId,
      restaurantId: restaurant.id,
      updatedAt: getNow(ctx),
    })
    .onConflictDoUpdate({
      target: carts.userId,
      set: {
        restaurantId: restaurant.id,
        updatedAt: getNow(ctx),
      },
    });

  const existingItem = await ctx.db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.userId, ctx.userId), eq(cartItems.dishId, dish.id)))
    .limit(1);

  if (input.replace_dish_id) {
    const removed = await ctx.db.delete(cartItems)
      .where(and(eq(cartItems.userId, ctx.userId), eq(cartItems.dishId, input.replace_dish_id)))
      .returning({ id: cartItems.dishId });
    if (!removed.length || existingItem.length) {
      throw new DomainError('INVALID_SWAP', 'The original line is missing or the replacement is already in the cart.',
        'Call view_cart and choose a different replacement.', 409);
    }
  }

  const nextQty =
    input.mode === 'increment' && existingItem.length > 0
      ? existingItem[0].quantity + input.quantity
      : input.quantity;
  if (nextQty > 50) {
    // Report the limit instead of silently clamping, so the agent never overstates the quantity.
    throw new DomainError(
      'QUANTITY_LIMIT',
      `That would make ${nextQty} × "${dish.name}"; the maximum is 50 per dish (currently ${existingItem[0]?.quantity ?? 0}).`,
      'Tell the user the 50-per-dish limit and ask for a quantity of 50 or fewer.',
      400,
    );
  }

  await ctx.db
    .insert(cartItems)
    .values({
      userId: ctx.userId,
      dishId: dish.id,
      quantity: nextQty,
      unitPriceInr: dish.priceInr,
    })
    .onConflictDoUpdate({
      target: [cartItems.userId, cartItems.dishId],
      set: {
        quantity: nextQty,
        unitPriceInr: dish.priceInr,
      },
    });

  return viewCart(ctx);
}
