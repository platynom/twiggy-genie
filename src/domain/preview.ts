/**
 * What: Order preview generator producing safety receipt and 10-min confirmation_id.
 * Why: Computes total_inr = subtotal_inr (no fee), budget warning, and >₹2,000 ack flag.
 * Called by: src/mcp/server.ts, src/app/api/orders/preview/route.ts.
 */

import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { cartItems, carts, dishes, orderPreviews, restaurants } from '@/db/schema';
import { computeCartHash, withCartTransaction } from './cart';
import { assertWithinHardLimits, loadHardLimits } from './spend-limit';
import { assertCartMeetsConstraints, constraintDigest, loadCartConstraints } from './cart-constraints';
import { DomainError } from './errors';
import { assertGroupCartStillValid } from './groups';
import { calculateEtaMinutes, getStaticCityCentroid, isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDisplayName } from './sanitizer';
import {
  getNow,
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  PREVIEW_TTL_MS,
  type DomainContext,
} from './types';

export interface PreviewOrderResponse {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
    diet_ok: boolean;
    allergen_ok: boolean;
  }>;
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number;
  safety_receipt: {
    all_items_diet_ok: boolean;
    all_items_allergen_ok: boolean;
    within_profile_budget: boolean;
    profile_budget_inr: number;
    over_2000: boolean;
    requires_high_value_ack: boolean;
    warnings: string[];
  };
}

export function resolvePreviewTtlMs(overrideMs?: number): number {
  const allowOverride =
    process.env.NODE_ENV !== 'production' && process.env.ALLOW_TEST_TTL_OVERRIDE === 'true';
  if (allowOverride && typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(50, Math.min(PREVIEW_TTL_MS, Math.round(overrideMs)));
  }
  return PREVIEW_TTL_MS;
}

export async function previewOrder(
  ctx: DomainContext,
  opts?: { ttlMsOverride?: number; maxTotalInr?: number },
): Promise<PreviewOrderResponse> {
  return withCartTransaction(ctx, (locked) => createPreview(locked, opts));
}

async function createPreview(
  ctx: DomainContext,
  opts?: { ttlMsOverride?: number; maxTotalInr?: number },
): Promise<PreviewOrderResponse> {
  const now = getNow(ctx);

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
      'Add at least one compliant dish with add_to_cart before calling preview_order.',
      400,
    );
  }

  const { restaurant } = cartRows[0];
  const openStatus = isRestaurantOpen(restaurant, now);
  if (!openStatus.is_open) {
    throw new DomainError(
      'RESTAURANT_CLOSED',
      `"${restaurant.name}" is currently closed (next open: ${openStatus.next_open_time ?? 'later'}).`,
      'Clear or replace your cart with items from an open restaurant.',
      409,
    );
  }

  const itemRows = await ctx.db
    .select({ item: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, ctx.userId));

  if (itemRows.length === 0) {
    throw new DomainError(
      'CART_EMPTY',
      'Your cart has no items.',
      'Add at least one compliant dish with add_to_cart before calling preview_order.',
      400,
    );
  }

  const receiptItems: PreviewOrderResponse['items'] = [];
  let allDietOk = true;
  let allAllergenOk = true;

  for (const row of itemRows) {
    if (!row.dish.isAvailable) {
      throw new DomainError(
        'DISH_UNAVAILABLE',
        `"${row.dish.name}" is no longer available.`,
        'Remove this item with add_to_cart(quantity: 0) and call preview_order again.',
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

    if (!compliance.diet_ok) allDietOk = false;
    if (!compliance.allergen_ok) allAllergenOk = false;

    if (!compliance.allowed) {
      throw new DomainError(
        !compliance.allergen_ok ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
        `Cart item "${row.dish.name}" violates your profile safety rules: ${compliance.blocked_reasons.join('; ')}.`,
        'Remove the blocked item with add_to_cart(quantity: 0) before previewing again.',
        422,
      );
    }

    receiptItems.push({
      dish_id: row.item.dishId,
      dish_name: sanitizeDisplayName(row.dish.name).clean_name,
      quantity: row.item.quantity,
      unit_price_inr: row.item.unitPriceInr,
      line_total_inr: row.item.quantity * row.item.unitPriceInr,
      diet_ok: compliance.diet_ok,
      allergen_ok: compliance.allergen_ok,
    });
  }

  receiptItems.sort((a, b) => a.dish_id.localeCompare(b.dish_id));

  const subtotal = receiptItems.reduce((s, i) => s + i.line_total_inr, 0);
  // The order total equals the item subtotal.
  const total = subtotal;

  const userCoords =
    ctx.profile.lat !== null && ctx.profile.lng !== null
      ? { lat: ctx.profile.lat, lng: ctx.profile.lng }
      : getStaticCityCentroid(restaurant.city) ?? { lat: restaurant.lat, lng: restaurant.lng };
  const maxPrepMin =
    itemRows.length > 0
      ? Math.max(...itemRows.map((r) => r.dish.prepMinutes))
      : restaurant.prepTimeMin;
  const eta = calculateEtaMinutes(
    maxPrepMin,
    { lat: restaurant.lat, lng: restaurant.lng },
    userCoords,
  );

  // A user-stated cap is a hard limit: no confirmation id is issued for a cart over it.
  // Every applicable hard limit (stored order limit, plan/group cap, per-call cap): strictest binds.
  assertWithinHardLimits(total, await loadHardLimits(ctx, opts?.maxTotalInr), 'This cart', { changed: 'No confirmation was issued.' });

  const withinBudget = total <= ctx.profile.defaultBudget;
  const over2000 = total > HIGH_VALUE_ORDER_THRESHOLD_INR;
  const warnings: string[] = [];

  if (!withinBudget) {
    warnings.push(
      `Order total ₹${total} exceeds your profile budget of ₹${ctx.profile.defaultBudget}.`,
    );
  }
  if (over2000) {
    warnings.push(
      `High-value order (₹${total} > ₹${HIGH_VALUE_ORDER_THRESHOLD_INR}). Explicit user confirmation is required: pass high_value_ack: true to place_order only after the user confirms the amount.`,
    );
  }

  const cartHash = computeCartHash(
    itemRows.map((r) => ({
      dishId: r.item.dishId,
      quantity: r.item.quantity,
      unitPriceInr: r.item.unitPriceInr,
    })),
  );

  // 128-bit random confirmation ID.
  const confirmationId = crypto.randomBytes(16).toString('hex');
  const ttlMs = resolvePreviewTtlMs(opts?.ttlMsOverride);
  const expiresAt = new Date(now.getTime() + ttlMs);

  // The preview is bound to the constraints it was checked under; place_order compares digests.
  const constraints = await loadCartConstraints(ctx.db, ctx.userId);
  await assertCartMeetsConstraints(ctx, constraints);
  if (constraints?.source === 'group') await assertGroupCartStillValid(ctx, constraints);

  await ctx.db.insert(orderPreviews).values({
    id: confirmationId,
    userId: ctx.userId,
    restaurantId: restaurant.id,
    cartHash,
    totalInr: total,
    etaMinutes: eta.eta_minutes,
    requiresHighValueAck: over2000,
    constraintDigest: constraints ? constraintDigest(constraints) : null,
    expiresAt,
    usedAt: null,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant_id: restaurant.id,
    restaurant_name: sanitizeDisplayName(restaurant.name).clean_name,
    items: receiptItems,
    subtotal_inr: subtotal,
    total_inr: total,
    eta_minutes: eta.eta_minutes,
    safety_receipt: {
      all_items_diet_ok: allDietOk,
      all_items_allergen_ok: allAllergenOk,
      within_profile_budget: withinBudget,
      profile_budget_inr: ctx.profile.defaultBudget,
      over_2000: over2000,
      requires_high_value_ack: over2000,
      warnings,
    },
  };
}
