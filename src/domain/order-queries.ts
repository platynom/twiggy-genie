/**
 * What: User-scoped order read/cancel operations (trackOrder, listOrders, cancelOrder).
 * Why: Separates lifecycle queries and cancellation rules from transactional placeOrder.
 * Called by: src/domain/order.ts (re-exported for REST routes and MCP tools).
 */

import { and, desc, eq, isNull } from 'drizzle-orm';
import { orderItems, orders, restaurants } from '@/db/schema';
import { DomainError } from './errors';
import { buildOrderSummary, type OrderSummary } from './order-summary';
import { computeOrderStatus } from './simulator';
import { getNow, type DomainContext } from './types';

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
  const items = await ctx.db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  return buildOrderSummary({
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: restaurant.name,
    status: order.status,
    totalInr: order.totalInr,
    prepTimeMin: order.prepTimeMin,
    etaMinutes: order.etaMinutes,
    deliveryAddress: order.deliveryAddress,
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    items,
    now,
  });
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
    const items = await ctx.db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    summaries.push(
      buildOrderSummary({
        orderId: order.id,
        restaurantId: order.restaurantId,
        restaurantName: restaurant.name,
        status: order.status,
        totalInr: order.totalInr,
        prepTimeMin: order.prepTimeMin,
        etaMinutes: order.etaMinutes,
        deliveryAddress: order.deliveryAddress,
        placedAt: order.placedAt,
        cancelledAt: order.cancelledAt,
        items,
        now,
      }),
    );
  }
  return summaries;
}

export async function cancelOrder(ctx: DomainContext, orderId: string): Promise<OrderSummary> {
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

  // Conditional update: only the first of two concurrent cancels wins, and its timestamp is kept.
  const updated = await ctx.db
    .update(orders)
    .set({ status: 'CANCELLED', cancelledAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, ctx.userId), isNull(orders.cancelledAt)))
    .returning({ id: orders.id });
  if (updated.length === 0) {
    throw new DomainError(
      'ORDER_ALREADY_CANCELLED',
      `Order "${orderId}" is already cancelled.`,
      'Call track_order to view the cancelled order summary.',
      409,
    );
  }

  return trackOrder(ctx, orderId);
}
