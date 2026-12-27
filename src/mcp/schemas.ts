/**
 * What: Typed Zod input and output schemas for all 8 required MCP tools.
 * Why: Provides machine-readable contracts and structuredContent validation for external LLMs.
 * Called by: src/mcp/server.ts, src/agent/system-prompt.ts.
 */

import { z } from 'zod';

/**
 * Zod input AND output raw shapes for all 8 Twiggy MCP tools.
 * Passed to `McpServer.registerTool(name, { inputSchema, outputSchema }, handler)`.
 */

export const searchRestaurantsInput = {
  city: z.string().optional().describe('City to search (defaults to the user profile city).'),
  query: z.string().optional().describe('Keyword matching restaurant name, cuisine, dish name, or tags (e.g. "biryani", "paneer", "dosa").'),
  cuisine: z.string().optional().describe('Cuisine substring filter (e.g. "North Indian", "South Indian", "Chinese", "Biryani"). Diet words such as "Jain" or "veg" are not cuisines: the profile diet is applied automatically.'),
  veg_only: z.boolean().optional().describe('Restrict results to vegetarian dishes in addition to the profile rules.'),
  max_price: z.number().nonnegative().optional().describe('Maximum dish price in INR (e.g. 350).'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating from 0 to 5 (e.g. 4.3).'),
  max_eta_minutes: z.number().positive().optional().describe('Maximum estimated delivery time in minutes (prep + travel).'),
  spice: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional().describe('Spice preference on 0-5 scale: mild (<=1), medium (2), spicy (>=3), extra_spicy (>=4).'),
};

export const searchRestaurantsOutput = {
  description_policy: z.literal('withheld_untrusted_text'),
  city: z.string(),
  applied_diet: z.string(),
  applied_allergens: z.array(z.string()),
  total_results: z.number(),
  next_step: z.string().optional(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisines: z.array(z.string()),
      rating: z.number(),
      price_band: z.number(),
      prep_time_min: z.number(),
      eta_minutes: z.number(),
      distance_km: z.number(),
      open_hours: z.string(),
      is_open: z.boolean(),
      next_open_time: z.string().nullable(),
      compliant_dishes_count: z.number(),
      matching_dishes_count: z.number(),
      min_compliant_price_inr: z.number().nullable(),
      sample_dishes: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          veg_type: z.string(),
          price_inr: z.number(),
          prep_minutes: z.number(),
          eta_minutes: z.number(),
          allergens: z.array(z.string()).nullable(),
          is_jain: z.boolean(),
          rating: z.number(),
          spice_level: z.number(),
          content_flags: z.array(z.string()),
        }),
      ),
      content_flags: z.array(z.string()),
    }),
  ),
};

export const getMenuInput = {
  restaurant_id: z.string().min(1).describe('Restaurant ID returned by search_restaurants (e.g. "R001").'),
};

export const getMenuOutput = {
  description_policy: z.literal('withheld_untrusted_text'),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    address: z.string(),
    cuisines: z.array(z.string()),
    rating: z.number(),
    price_band: z.number(),
    prep_time_min: z.number(),
    eta_minutes: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    next_open_time: z.string().nullable(),
    content_flags: z.array(z.string()),
  }),
  applied_diet: z.string(),
  applied_allergens: z.array(z.string()),
  dishes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      content_flags: z.array(z.string()),
      veg_type: z.string(),
      price_inr: z.number(),
      prep_minutes: z.number(),
      eta_minutes: z.number(),
      rating: z.number(),
      category: z.string(),
      is_veg: z.boolean(),
      is_jain: z.boolean(),
      contains_egg: z.boolean(),
      spice_level: z.number(),
      allergens: z.array(z.string()).nullable(),
      tags: z.array(z.string()),
      is_available: z.boolean(),
      allowed_for_you: z.boolean(),
      blocked_reasons: z.array(z.string()),
    }),
  ),
};

export const cartOutput = {
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  is_open: z.boolean().nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      dish_name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
      line_total_inr: z.number(),
    }),
  ),
  subtotal_inr: z.number(),
  total_inr: z.number(),
  item_count: z.number(),
};

export const addToCartInput = {
  dish_id: z.string().min(1).describe('Dish ID from get_menu (pick only dishes with allowed_for_you: true).'),
  quantity: z.number().int().min(0).max(50).describe('Desired quantity (1-50). Pass 0 to remove the item from the cart.'),
  replace_dish_id: z.string().min(1).optional().describe('Swap this existing cart line for dish_id atomically. Keeps other lines.'),
  replace_cart: z.boolean().optional().describe('Set true ONLY after user confirms clearing an existing cart from a different restaurant.'),
  mode: z.enum(['set', 'increment']).optional().describe('"set" (default) replaces the item quantity; "increment" adds to the existing quantity.'),
  max_total_inr: z.number().positive().optional().describe('Optional. If the user stated a spending limit (e.g. "under ₹400"), pass it here; the edit is rejected and the cart left unchanged with BUDGET_EXCEEDED instead of going over it.'),
};

export const viewCartInput = {};

export const previewOrderInput = {
  max_total_inr: z.number().positive().optional().describe('Optional. If the user stated a spending limit (e.g. "under ₹400"), pass it here; no confirmation_id is issued (BUDGET_EXCEEDED) with BUDGET_EXCEEDED instead of going over it.'),
};

export const previewOrderOutput = {
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      dish_name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
      line_total_inr: z.number(),
      diet_ok: z.boolean(),
      allergen_ok: z.boolean(),
    }),
  ),
  subtotal_inr: z.number(),
  total_inr: z.number(),
  eta_minutes: z.number(),
  safety_receipt: z.object({
    all_items_diet_ok: z.boolean(),
    all_items_allergen_ok: z.boolean(),
    within_profile_budget: z.boolean(),
    profile_budget_inr: z.number(),
    over_2000: z.boolean(),
    requires_high_value_ack: z.boolean(),
    warnings: z.array(z.string()),
  }),
};

export const orderSummaryOutput = {
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  total_inr: z.number(),
  eta_minutes: z.number(),
  elapsed_minutes: z.number(),
  minutes_remaining: z.number(),
  delivery_address: z.string(),
  placed_at: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      dish_name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
      line_total_inr: z.number(),
    }),
  ),
  timeline: z.array(
    z.object({
      stage: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
      at_minute: z.number(),
      reached: z.boolean(),
    }),
  ),
};

export const placeOrderInput = {
  confirmation_id: z.string().min(1).describe('Unused, unexpired confirmation_id returned by preview_order for the exact current cart.'),
  high_value_ack: z.boolean().optional().describe('Required when safety_receipt.requires_high_value_ack is true (total > ₹2,000). Set true ONLY after TWO separate user replies: a first "yes" to the preview, then a second reply that confirms the exact ₹ amount after you ask again. Exactly ₹2,000 needs only the ordinary yes.'),
  max_total_inr: z.number().positive().optional().describe('Optional. If the user stated a spending limit (e.g. "under ₹400"), pass it here; the call fails with BUDGET_EXCEEDED instead of going over it.'),
};

export const trackOrderInput = {
  order_id: z.string().min(1).describe('Order ID belonging to the authenticated user (e.g. "ord-...").'),
};

export const cancelOrderInput = {
  order_id: z.string().min(1).describe('Order ID belonging to the authenticated user. Cancellation is only allowed while status is PLACED or ACCEPTED.'),
};
