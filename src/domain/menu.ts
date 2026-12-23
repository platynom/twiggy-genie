/**
 * What: Menu loader annotating every dish with allowed_for_you and blocked_reasons.
 * Why: Withholds free-text descriptions from MCP while sanitizing display names.
 * Called by: src/mcp/server.ts, src/app/api/restaurants/[id]/menu/route.ts.
 */

import { eq, inArray } from 'drizzle-orm';
import { dishes, restaurants } from '@/db/schema';
import { DomainError } from './errors';
import { calculateEtaMinutes, getStaticCityCentroid, isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDescription, sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';

export interface MenuOptions {
  /**
   * Default `false` (used by MCP): withholds all free-text descriptions so novel
   * prompt injections cannot reach external LLM agents.
   * Only the web UI opts in to plain-text sanitized descriptions.
   */
  includeDescriptions?: boolean;
}

export interface MenuDishView {
  id: string;
  name: string;
  content_flags: string[];
  veg_type: string;
  price_inr: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  category: string;
  is_veg: boolean;
  is_jain: boolean;
  contains_egg: boolean;
  spice_level: number;
  allergens: string[] | null;
  tags: string[];
  is_available: boolean;
  allowed_for_you: boolean;
  blocked_reasons: string[];
  restaurant_provided_description?: string;
}

export interface MenuResponse {
  description_policy: 'withheld_untrusted_text' | 'sanitized_ui_only';
  restaurant: {
    id: string;
    name: string;
    city: string;
    address: string;
    cuisines: string[];
    rating: number;
    price_band: number;
    prep_time_min: number;
    eta_minutes: number;
    open_hours: string;
    is_open: boolean;
    next_open_time: string | null;
    content_flags: string[];
    restaurant_provided_description?: string;
  };
  applied_diet: string;
  applied_allergens: string[];
  dishes: MenuDishView[];
}

export async function getMenu(
  ctx: DomainContext,
  restaurantId: string,
  opts?: MenuOptions,
): Promise<MenuResponse> {
  const includeDescriptions = opts?.includeDescriptions === true;
  const descriptionPolicy = includeDescriptions
    ? ('sanitized_ui_only' as const)
    : ('withheld_untrusted_text' as const);

  const rows = await ctx.db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (rows.length === 0) {
    throw new DomainError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant "${restaurantId}" was not found.`,
      'Call search_restaurants first to get a valid restaurant_id.',
      404,
    );
  }

  const r = rows[0];
  const now = getNow(ctx);
  const openStatus = isRestaurantOpen(r, now);
  const userCoords =
    ctx.profile.lat !== null && ctx.profile.lng !== null
      ? { lat: ctx.profile.lat, lng: ctx.profile.lng }
      : getStaticCityCentroid(r.city) ?? { lat: r.lat, lng: r.lng };
  const eta = calculateEtaMinutes(r.prepTimeMin, { lat: r.lat, lng: r.lng }, userCoords);
  const restCleanName = sanitizeDisplayName(r.name);
  const restSanitizedDesc = sanitizeDescription(r.description);

  const restFlags = new Set<string>(restCleanName.content_flags);
  if (includeDescriptions) {
    for (const f of restSanitizedDesc.content_flags) restFlags.add(f);
  }

  const dishRows = await ctx.db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, r.id));

  const menuDishes: MenuDishView[] = dishRows.map((d) => {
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
    const blockedReasons = [...compliance.blocked_reasons];
    if (!d.isAvailable) {
      blockedReasons.push('dish_unavailable');
    }

    const dishCleanName = sanitizeDisplayName(d.name);
    const dishSanitizedDesc = sanitizeDescription(d.description);
    const dishFlags = new Set<string>(dishCleanName.content_flags);
    if (includeDescriptions) {
      for (const f of dishSanitizedDesc.content_flags) dishFlags.add(f);
    }

    const entry: MenuDishView = {
      id: d.id,
      name: dishCleanName.clean_name,
      content_flags: Array.from(dishFlags).sort(),
      veg_type: d.vegType,
      price_inr: d.priceInr,
      prep_minutes: d.prepMinutes,
      eta_minutes: d.prepMinutes + eta.travel_min,
      rating: d.rating,
      category: d.category,
      is_veg: d.isVeg,
      is_jain: d.isJain,
      contains_egg: d.containsEgg,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      tags: d.tags,
      is_available: d.isAvailable,
      allowed_for_you: d.isAvailable && compliance.allowed,
      blocked_reasons: blockedReasons,
    };

    if (includeDescriptions) {
      entry.restaurant_provided_description = dishSanitizedDesc.untrusted_description;
    }

    return entry;
  });

  menuDishes.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  const restaurantObj: MenuResponse['restaurant'] = {
    id: r.id,
    name: restCleanName.clean_name,
    city: r.city,
    address: r.address,
    cuisines: r.cuisines,
    rating: r.rating,
    price_band: r.priceBand,
    prep_time_min: r.prepTimeMin,
    eta_minutes: eta.eta_minutes,
    open_hours: openStatus.open_hours,
    is_open: openStatus.is_open,
    next_open_time: openStatus.next_open_time,
    content_flags: Array.from(restFlags).sort(),
  };

  if (includeDescriptions) {
    restaurantObj.restaurant_provided_description = restSanitizedDesc.untrusted_description;
  }

  return {
    description_policy: descriptionPolicy,
    restaurant: restaurantObj,
    applied_diet: ctx.profile.diet,
    applied_allergens: ctx.profile.allergens,
    dishes: menuDishes,
  };
}

/**
 * Flags found in the restaurant-written descriptions of these restaurants (labels only, never text).
 * For the user's "What the assistant saw" panel: MCP output omits these on purpose, so the model
 * learns nothing from withheld text; the user still deserves to know something was withheld.
 */
export async function getWithheldDescriptionFlags(
  db: DomainContext['db'],
  restaurantIds: string[],
): Promise<Array<{ id: string; flags: string[] }>> {
  const ids = Array.from(new Set(restaurantIds)).slice(0, 50);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: restaurants.id, description: restaurants.description })
    .from(restaurants)
    .where(inArray(restaurants.id, ids));
  return rows
    .map((r) => ({ id: r.id, flags: sanitizeDescription(r.description).content_flags }))
    .filter((r) => r.flags.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
}
