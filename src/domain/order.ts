import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import {
  cartItems,
  carts,
  dishes,
  orderItems,
  orderPreviews,
  orders,
  profiles,
  restaurants,
} from '@/db/schema';
import { computeCartHash } from './cart';
import { DomainError } from './errors';
import { isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDisplayName } from './sanitizer';
import { computeOrderStatus, type OrderStatus } from './simulator';
import { getNow, HIGH_VALUE_ORDER_THRESHOLD_INR, type DomainContext } from './types';

export interface PlaceOrderInput {
  confirmation_id: string;
  high_value_ack?: boolean;
}

export interface OrderSummary {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  total_inr: number;
  eta_minutes: number;
  elapsed_minutes: number;
  minutes_remaining: number;
  delivery_address: string;
  placed_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }>;
  timeline: Array<{ stage: OrderStatus; at_minute: number; reached: boolean }>;
}

/**
 * Places an order strictly using a valid, unused, unexpired confirmation_id from preview_order.
 * Uses an atomic conditional UPDATE on `order_previews` to prevent double-spend / replay races.
 */
export async function placeOrder(
  ctx: DomainContext,
  input: PlaceOrderInput,
): Promise<OrderSummary> {
  const now = getNow(ctx);

  // Pre-check preview ownership & high-value ack BEFORE consuming the confirmation_id
  // so that forgetting `high_value_ack: true` lets the agent ask the user and retry cleanly.
  const preCheckRows = await ctx.db
    .select()
    .from(orderPreviews)
    .where(
      and(
        eq(orderPreviews.id, input.confirmation_id),
        eq(orderPreviews.userId, ctx.userId),
      ),
    )
    .limit(1);

  if (preCheckRows.length === 0) {
    // Never leak whether another user owns this confirmation_id.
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
  if (pre.requiresHighValueAck && input.high_value_ack !== true) {
    throw new DomainError(
      'HIGH_VALUE_ACK_REQUIRED',
      `Order total ₹${pre.totalInr} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR}. Explicit high-value confirmation is required.`,
      `Ask the user to explicitly confirm the ₹${pre.totalInr} order total, then call place_order again with the same confirmation_id and high_value_ack: true.`,
      409,
    );
  }

  // Verify cart still matches preview hash & restaurant is open & items compliant.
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

  const maxPrepMin =
    itemRows.length > 0
      ? Math.max(...itemRows.map((r) => r.dish.prepMinutes))
      : restaurant.prepTimeMin;

  // HARD INVARIANT: delivery address is ALWAYS sourced from the authenticated user's
  // persisted `profiles` row in Postgres — never from tool input or caller context.
  const profileRows = await ctx.db
    .select({ address: profiles.address, city: profiles.city })
    .from(profiles)
    .where(eq(profiles.userId, ctx.userId))
    .limit(1);

  if (profileRows.length === 0) {
    throw new DomainError(
      'PROFILE_NOT_FOUND',
      'User profile not found for delivery address verification.',
      'Ensure your account profile exists before placing an order.',
      404,
    );
  }

  const dbProfile = profileRows[0];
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
  // If ANY step fails, Postgres rolls back everything so confirmation_id is NOT consumed.
  await ctx.db.transaction(async (tx) => {
    const consumed = await tx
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

    await tx.insert(orders).values({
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

    await tx.insert(orderItems).values(savedItems);
    await tx.delete(carts).where(eq(carts.userId, ctx.userId));
  });

  const sim = computeOrderStatus(
    {
      status: 'PLACED',
      placedAt: now,
      prepTimeMin: maxPrepMin,
      etaMinutes: pre.etaMinutes,
      cancelledAt: null,
    },
    now,
  );

  return {
    order_id: orderId,
    restaurant_id: restaurant.id,
    restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
    status: sim.status,
    total_inr: pre.totalInr,
    eta_minutes: pre.etaMinutes,
    elapsed_minutes: sim.elapsed_minutes,
    minutes_remaining: sim.minutes_remaining,
    delivery_address: deliveryAddress,
    placed_at: now.toISOString(),
    items: savedItems.map((i) => ({
      dish_id: i.dishId,
      dish_name: i.dishName,
      quantity: i.quantity,
      unit_price_inr: i.unitPriceInr,
      line_total_inr: i.quantity * i.unitPriceInr,
    })),
    timeline: sim.timeline,
  };
}

export async function trackOrder(ctx: DomainContext, orderId: string): Promise<OrderSummary> {
  const now = getNow(ctx);
  const rows = await ctx.db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, ctx.userId)))
    .limit(1);

  if (rows.length === 0) {
    throw new DomainError(
      'ORDER_NOT_FOUND',
      `Order "${orderId}" was not found.`,
      'Verify the order_id belongs to your account.',
      404,
    );
  }

  const { order, restaurant } = rows[0];
  const items = await ctx.db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const sim = computeOrderStatus(
    {
      status: order.status,
      placedAt: order.placedAt,
      prepTimeMin: order.prepTimeMin,
      etaMinutes: order.etaMinutes,
      cancelledAt: order.cancelledAt,
    },
    now,
  );

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
    status: sim.status,
    total_inr: order.totalInr,
    eta_minutes: order.etaMinutes,
    elapsed_minutes: sim.elapsed_minutes,
    minutes_remaining: sim.minutes_remaining,
    delivery_address: order.deliveryAddress,
    placed_at: order.placedAt.toISOString(),
    items: items.map((i) => ({
      dish_id: i.dishId,
      dish_name: sanitizeDisplayName(i.dishName).clean_name,
      quantity: i.quantity,
      unit_price_inr: i.unitPriceInr,
      line_total_inr: i.quantity * i.unitPriceInr,
    })),
    timeline: sim.timeline,
  };
}

export async function listOrders(ctx: DomainContext): Promise<OrderSummary[]> {
  const now = getNow(ctx);
  const rows = await ctx.db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, ctx.userId))
    .orderBy(desc(orders.placedAt));

  const summaries: OrderSummary[] = [];
  for (const { order, restaurant } of rows) {
    const items = await ctx.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    const sim = computeOrderStatus(
      {
        status: order.status,
        placedAt: order.placedAt,
        prepTimeMin: order.prepTimeMin,
        etaMinutes: order.etaMinutes,
        cancelledAt: order.cancelledAt,
      },
      now,
    );
    summaries.push({
      order_id: order.id,
      restaurant_id: order.restaurantId,
      restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
      status: sim.status,
      total_inr: order.totalInr,
      eta_minutes: order.etaMinutes,
      elapsed_minutes: sim.elapsed_minutes,
      minutes_remaining: sim.minutes_remaining,
      delivery_address: order.deliveryAddress,
      placed_at: order.placedAt.toISOString(),
      items: items.map((i) => ({
        dish_id: i.dishId,
        dish_name: sanitizeDisplayName(i.dishName).clean_name,
        quantity: i.quantity,
        unit_price_inr: i.unitPriceInr,
        line_total_inr: i.quantity * i.unitPriceInr,
      })),
      timeline: sim.timeline,
    });
  }
  return summaries;
}

export async function cancelOrder(
  ctx: DomainContext,
  orderId: string,
): Promise<OrderSummary> {
  const now = getNow(ctx);
  const rows = await ctx.db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, ctx.userId)))
    .limit(1);

  if (rows.length === 0) {
    throw new DomainError(
      'ORDER_NOT_FOUND',
      `Order "${orderId}" was not found.`,
      'Verify the order_id belongs to your account.',
      404,
    );
  }

  const { order } = rows[0];
  if (order.status === 'CANCELLED' || order.cancelledAt !== null) {
    throw new DomainError(
      'ORDER_ALREADY_CANCELLED',
      `Order "${orderId}" is already cancelled.`,
      'Call track_order to view the cancelled order summary.',
      409,
    );
  }

  const sim = computeOrderStatus(
    {
      status: order.status,
      placedAt: order.placedAt,
      prepTimeMin: order.prepTimeMin,
      etaMinutes: order.etaMinutes,
      cancelledAt: order.cancelledAt,
    },
    now,
  );

  if (sim.status !== 'PLACED' && sim.status !== 'ACCEPTED') {
    throw new DomainError(
      'ORDER_NOT_CANCELLABLE',
      `Order "${orderId}" is currently ${sim.status} and can no longer be cancelled (cancellation is only allowed in PLACED or ACCEPTED).`,
      'Call track_order to follow the delivery status.',
      409,
    );
  }

  await ctx.db
    .update(orders)
    .set({ status: 'CANCELLED', cancelledAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, ctx.userId)));

  return trackOrder(ctx, orderId);
}
