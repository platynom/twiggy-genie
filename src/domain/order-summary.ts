/**
 * What: Shared OrderSummary shape and mapper combining DB order rows with simulated status.
 * Why: Eliminates duplication across placeOrder, trackOrder, and listOrders.
 * Called by: src/domain/order.ts, src/domain/order-queries.ts.
 */

import { sanitizeDisplayName } from './sanitizer';
import { computeOrderStatus, type OrderStatus } from './simulator';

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

export function buildOrderSummary(opts: {
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  totalInr: number;
  prepTimeMin: number;
  etaMinutes: number;
  deliveryAddress: string;
  placedAt: Date;
  cancelledAt: Date | null;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPriceInr: number;
  }>;
  now: Date;
}): OrderSummary {
  const sim = computeOrderStatus(
    {
      status: opts.status,
      placedAt: opts.placedAt,
      prepTimeMin: opts.prepTimeMin,
      etaMinutes: opts.etaMinutes,
      cancelledAt: opts.cancelledAt,
    },
    opts.now,
  );
  return {
    order_id: opts.orderId,
    restaurant_id: opts.restaurantId,
    restaurant_name: sanitizeDisplayName(opts.restaurantName).clean_name,
    status: sim.status,
    total_inr: opts.totalInr,
    eta_minutes: opts.etaMinutes,
    elapsed_minutes: sim.elapsed_minutes,
    minutes_remaining: sim.minutes_remaining,
    delivery_address: opts.deliveryAddress,
    placed_at: opts.placedAt.toISOString(),
    items: opts.items.map((i) => ({
      dish_id: i.dishId,
      dish_name: sanitizeDisplayName(i.dishName).clean_name,
      quantity: i.quantity,
      unit_price_inr: i.unitPriceInr,
      line_total_inr: i.quantity * i.unitPriceInr,
    })),
    timeline: sim.timeline,
  };
}
