import { eq } from 'drizzle-orm';
import { dishes, restaurants } from '@/db/schema';
import { DomainError } from './errors';
import { calculateEtaMinutes, getStaticCityCentroid, isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDescription } from './sanitizer';
import { getNow, type DomainContext } from './types';

export interface MenuDishView {
  id: string;
  name: string;
  untrusted_description: string;
  content_flags: string[];
  price_inr: number;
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
}

export interface MenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    address: string;
    cuisines: string[];
    rating: number;
    prep_time_min: number;
    eta_minutes: number;
    is_open: boolean;
    next_open_time: string | null;
    untrusted_description: string;
    content_flags: string[];
  };
  applied_diet: string;
  applied_allergens: string[];
  dishes: MenuDishView[];
}

export async function getMenu(
  ctx: DomainContext,
  restaurantId: string,
): Promise<MenuResponse> {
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
  const restSanitized = sanitizeDescription(r.description);

  const dishRows = await ctx.db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, r.id));

  const menuDishes: MenuDishView[] = dishRows.map((d) => {
    const compliance = checkDishCompliance(
      {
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
    const dishSanitized = sanitizeDescription(d.description);
    return {
      id: d.id,
      name: d.name,
      untrusted_description: dishSanitized.untrusted_description,
      content_flags: dishSanitized.content_flags,
      price_inr: d.priceInr,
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
  });

  menuDishes.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      address: r.address,
      cuisines: r.cuisines,
      rating: r.rating,
      prep_time_min: r.prepTimeMin,
      eta_minutes: eta.eta_minutes,
      is_open: openStatus.is_open,
      next_open_time: openStatus.next_open_time,
      untrusted_description: restSanitized.untrusted_description,
      content_flags: restSanitized.content_flags,
    },
    applied_diet: ctx.profile.diet,
    applied_allergens: ctx.profile.allergens,
    dishes: menuDishes,
  };
}
