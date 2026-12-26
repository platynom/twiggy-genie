/**
 * What: Transactional order placement (`placeOrder`) guarded by single-use confirmation_id.
 * Why: Enforces cart hash match, high-value ack, compliance re-check, and DB-only delivery address.
 * Called by: src/mcp/server.ts, src/app/api/orders/route.ts, domain tests.
 */

import crypto from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import {
  cartItems,
  carts,
  dishes,
  orderItems,
  orderPreviews,
  orders,
  restaurants,
} from '@/db/schema';
import { computeCartHash, withCartTransaction } from './cart';
import { assertWithinHardLimits, clearSpendLimit, loadHardLimits } from './spend-limit';
import { assertCartMeetsConstraints, clearCartConstraints, constraintDigest, loadCartConstraints } from './cart-constraints';
import { DomainError } from './errors';
import { assertGroupCartStillValid, markGroupOrdered } from './groups';
import { isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { buildOrderSummary, type OrderSummary } from './order-summary';
import { sanitizeDisplayName } from './sanitizer';
import { getNow, HIGH_VALUE_ORDER_THRESHOLD_INR, type DomainContext } from './types';

export { cancelOrder, listOrders, trackOrder } from './order-queries';
export type { OrderSummary } from './order-summary';

interface PlaceOrderInput {
  confirmation_id: string;
  high_value_ack?: boolean;
  /** Optional user-stated spending cap; checked before the confirmation id is consumed. */
  max_total_inr?: number;
}

export async function placeOrder(
  ctx: DomainContext,
  input: PlaceOrderInput,
): Promise<OrderSummary> {
  return withCartTransaction(ctx, (locked) => placeFromLockedCart(locked, input));
}

async function placeFromLockedCart(ctx: DomainContext, input: PlaceOrderInput): Promise<OrderSummary> {
  const now = getNow(ctx);

  // Pre-check ownership & high-value ack BEFORE consuming confirmation_id so forgetting
  // `high_value_ack: true` lets the agent ask the user and retry with the same ID.
  const preCheckRows = await ctx.db
    .select()
    .from(orderPreviews)
    .where(and(eq(orderPreviews.id, input.confirmation_id), eq(orderPreviews.userId, ctx.userId)))
    .limit(1);

  if (preCheckRows.length === 0) {
    throw new DomainError(
      'CONFIRMATION_NOT_FOUND',
      'The confirmation_id is invalid or does not belong to your account.',
      'Call preview_order to obtain a fresh confirmation_id for your current cart.',
      404,
    );
  }

  const pre = preCheckRows[0];
  if (pre.usedAt !== null) {
    throw new DomainError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used to place an order.',
      'Call preview_order if you want to place a new order.',
      409,
    );
  }
  if (pre.expiresAt.getTime() <= now.getTime()) {
    throw new DomainError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired (previews expire after 10 minutes).',
      'Call preview_order to generate a fresh confirmation_id.',
      409,
    );
  }
  // Like the high-value check, this runs before the id is consumed so it stays usable.
  // Revalidated at placement against the limits as they are NOW, not as they were at preview time.
  assertWithinHardLimits(pre.totalInr, await loadHardLimits(ctx, input.max_total_inr), 'Placing this order', { changed: 'No order was placed.' });
  if (pre.requiresHighValueAck && input.high_value_ack !== true) {
    throw new DomainError(
      'HIGH_VALUE_ACK_REQUIRED',
      `Order total ₹${pre.totalInr} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR}. Explicit high-value confirmation is required.`,
      `Ask the user to explicitly confirm the ₹${pre.totalInr} order total, then call place_order again with the same confirmation_id and high_value_ack: true.`,
      409,
    );
  }

  const cartRows = await ctx.db
    .select({ cart: carts, restaurant: restaurants })
    .from(carts)
    .innerJoin(restaurants, eq(carts.restaurantId, restaurants.id))
    .where(eq(carts.userId, ctx.userId))
    .limit(1);

  if (cartRows.length === 0) {
    throw new DomainError(
      'CART_EMPTY',
      'Your cart is empty.',
      'Add items with add_to_cart and call preview_order again.',
      400,
    );
  }

  const { restaurant } = cartRows[0];
  if (restaurant.id !== pre.restaurantId) {
    throw new DomainError(
      'CART_MODIFIED',
      'Your cart restaurant changed after preview_order was generated.',
      'Call preview_order again to review the updated cart and get a new confirmation_id.',
      409,
    );
  }

  const itemRows = await ctx.db
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, ctx.userId));

  const currentHash = computeCartHash(
    itemRows.map((r) => ({
      dishId: r.item.dishId,
      quantity: r.item.quantity,
      unitPriceInr: r.item.unitPriceInr,
    })),
  );

  if (currentHash !== pre.cartHash) {
    throw new DomainError(
      'CART_MODIFIED',
      'Your cart contents or prices changed after preview_order was called.',
      'Call preview_order again to confirm the updated cart and receive a new confirmation_id.',
      409,
    );
  }

  const openStatus = isRestaurantOpen(restaurant, now);
  if (!openStatus.is_open) {
    throw new DomainError(
      'RESTAURANT_CLOSED',
      `"${restaurant.name}" is now closed (next open: ${openStatus.next_open_time ?? 'later'}).`,
      'Choose an open restaurant and start a new order.',
      409,
    );
  }

  for (const row of itemRows) {
    if (!row.dish.isAvailable) {
      throw new DomainError(
        'DISH_UNAVAILABLE',
        `"${row.dish.name}" is no longer available.`,
        'Remove it from your cart and call preview_order again.',
        409,
      );
    }
    const compliance = checkDishCompliance(
      {
        vegType: (row.dish.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined,
        isVeg: row.dish.isVeg,
        isJain: row.dish.isJain,
        containsEgg: row.dish.containsEgg,
        allergens: row.dish.allergens,
      },
      ctx.profile,
    );
    if (!compliance.allowed) {
      throw new DomainError(
        !compliance.allergen_ok ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
        `Dish "${row.dish.name}" is blocked for your profile: ${compliance.blocked_reasons.join('; ')}.`,
        'Remove the blocked dish and call preview_order again.',
        422,
      );
    }
  }

  // A plan attached, changed or left after the preview means the user approved something else.
  const constraints = await loadCartConstraints(ctx.db, ctx.userId);
  const currentDigest = constraints ? constraintDigest(constraints) : null;
  if (currentDigest !== (pre.constraintDigest ?? null)) {
    throw new DomainError(
      'CART_MODIFIED',
      'The meal plan attached to this cart changed after preview_order was called.',
      'Call preview_order again to review the cart under the current plan and receive a new confirmation_id.',
      409,
    );
  }
  await assertCartMeetsConstraints(ctx, constraints);
  if (constraints?.source === 'group') await assertGroupCartStillValid(ctx, constraints);

  const maxPrepMin =
    itemRows.length > 0
      ? Math.max(...itemRows.map((r) => r.dish.prepMinutes))
      : restaurant.prepTimeMin;

  // withCartTransaction reloaded and locked this user's persisted profile.
  const dbProfile = ctx.profile;
  const orderId = `ord-${crypto.randomUUID().slice(0, 12)}`;
  const deliveryAddress = dbProfile.address.trim() || `${dbProfile.city} City Center`;
  const savedItems = itemRows.map((row) => ({
    orderId,
    dishId: row.item.dishId,
    dishName: sanitizeDisplayName(row.dish.name).clean_name,
    quantity: row.item.quantity,
    unitPriceInr: row.item.unitPriceInr,
  }));

  // Single ACID transaction: claim confirmation_id -> insert order -> insert order_items -> clear cart.
  const consumed = await ctx.db
    .update(orderPreviews)
    .set({ usedAt: now })
    .where(
      and(
        eq(orderPreviews.id, input.confirmation_id),
        eq(orderPreviews.userId, ctx.userId),
        isNull(orderPreviews.usedAt),
        gt(orderPreviews.expiresAt, now),
      ),
    )
    .returning({ id: orderPreviews.id });

  if (consumed.length === 0) {
    throw new DomainError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id was already consumed or expired.',
      'Call preview_order to obtain a fresh confirmation_id.',
      409,
    );
  }

  await ctx.db.insert(orders).values({
    id: orderId,
    userId: ctx.userId,
    restaurantId: restaurant.id,
    previewId: pre.id,
    status: 'PLACED',
    totalInr: pre.totalInr,
    prepTimeMin: maxPrepMin,
    etaMinutes: pre.etaMinutes,
    deliveryAddress,
    highValueAck: input.high_value_ack === true,
    placedAt: now,
    cancelledAt: null,
  });

  await ctx.db.insert(orderItems).values(savedItems);
  await ctx.db.delete(carts).where(eq(carts.userId, ctx.userId));
  // The plan is fulfilled by this order; later carts start unrestricted (beyond the profile).
  if (constraints?.source === 'group' && constraints.groupId) await markGroupOrdered(ctx.db, constraints.groupId, orderId, now);
  if (constraints) await clearCartConstraints(ctx);
  // The stated order limit belonged to this order: the next, unrelated order starts without it.
  await clearSpendLimit(ctx);

  return buildOrderSummary({
    orderId,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    status: 'PLACED',
    totalInr: pre.totalInr,
    prepTimeMin: maxPrepMin,
    etaMinutes: pre.etaMinutes,
    deliveryAddress,
    placedAt: now,
    cancelledAt: null,
    items: savedItems,
    now,
  });
}
