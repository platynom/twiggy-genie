/**
 * What: "Your usual" repeat-order finder from past non-cancelled orders.
 * Why: Re-checks current diet, allergen, availability, and open status before suggesting.
 * Called by: src/app/api/preferences/usual/route.ts, unit tests.
 */

import { desc, eq, inArray } from 'drizzle-orm';
import { dishes, orderItems, orders, restaurants } from '@/db/schema';
import { isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';

export interface UsualOrderSuggestion {
  restaurant_id: string;
  restaurant_name: string;
  is_open: boolean;
  order_count: number;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_inr: number;
  }>;
  excluded_items: Array<{
    dish_id: string;
    dish_name: string;
    reasons: string[];
  }>;
}

/**
 * G2: Preference memory ("Your usual from X?").
 * Strictly scoped to `ctx.userId`. Re-checks current diet, allergen, availability,
 * and restaurant open status so a later profile update (e.g. adding a dairy allergy)
 * can NEVER sneak an unsafe past favorite back into a reorder suggestion.
 */
export async function getUsualOrderSuggestion(
  ctx: DomainContext,
): Promise<UsualOrderSuggestion | null> {
  const userOrders = await ctx.db
    .select({
      id: orders.id,
      restaurantId: orders.restaurantId,
      status: orders.status,
      placedAt: orders.placedAt,
    })
    .from(orders)
    .where(eq(orders.userId, ctx.userId))
    .orderBy(desc(orders.placedAt));

  const validOrders = userOrders.filter((o) => o.status !== 'CANCELLED');
  if (validOrders.length === 0) return null;

  // Count frequency per restaurant (tie-break by most recent order).
  const restStats = new Map<string, { count: number; latest: number }>();
  for (const o of validOrders) {
    const prev = restStats.get(o.restaurantId);
    const ts = o.placedAt.getTime();
    if (!prev) {
      restStats.set(o.restaurantId, { count: 1, latest: ts });
    } else {
      restStats.set(o.restaurantId, { count: prev.count + 1, latest: Math.max(prev.latest, ts) });
    }
  }

  const topEntry = Array.from(restStats.entries()).sort(
    (a, b) => b[1].count - a[1].count || b[1].latest - a[1].latest,
  )[0];
  const [topRestId, topStat] = topEntry;

  const restRows = await ctx.db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, topRestId))
    .limit(1);
  if (restRows.length === 0) return null;
  const restaurant = restRows[0];

  const topOrderIds = validOrders
    .filter((o) => o.restaurantId === topRestId)
    .map((o) => o.id);
  const pastItems = await ctx.db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, topOrderIds));

  // Tally dishes ordered at that restaurant.
  const dishCounts = new Map<string, { times: number; lastQty: number }>();
  for (const item of pastItems) {
    const prev = dishCounts.get(item.dishId);
    dishCounts.set(item.dishId, {
      times: (prev?.times ?? 0) + 1,
      lastQty: item.quantity,
    });
  }

  const dishIds = Array.from(dishCounts.keys());
  if (dishIds.length === 0) return null;

  const dishRows = await ctx.db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, dishIds));

  const safeItems: UsualOrderSuggestion['items'] = [];
  const excludedItems: UsualOrderSuggestion['excluded_items'] = [];

  for (const d of dishRows) {
    const cleanName = sanitizeDisplayName(d.name).clean_name;
    const compliance = checkDishCompliance(
      {
        vegType: (d.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined,
        isVeg: d.isVeg,
        isJain: d.isJain,
        containsEgg: d.containsEgg,
        allergens: d.allergens,
      },
      ctx.profile,
    );
    if (!d.isAvailable || !compliance.allowed) {
      excludedItems.push({
        dish_id: d.id,
        dish_name: cleanName,
        reasons: d.isAvailable ? compliance.blocked_reasons : ['dish_unavailable'],
      });
      continue;
    }
    const stat = dishCounts.get(d.id);
    safeItems.push({
      dish_id: d.id,
      dish_name: cleanName,
      quantity: Math.max(1, stat?.lastQty ?? 1),
      unit_price_inr: d.priceInr,
    });
  }

  if (safeItems.length === 0) return null;

  const openStatus = isRestaurantOpen(restaurant, getNow(ctx));
  return {
    restaurant_id: restaurant.id,
    restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
    is_open: openStatus.is_open,
    order_count: topStat.count,
    items: safeItems.slice(0, 3),
    excluded_items: excludedItems,
  };
}
