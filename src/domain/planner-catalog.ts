/**
 * What: Loads one city's restaurants and dishes for the planner in two queries.
 * Why: The planner must check the whole city, not the first search samples, and use the same
 *      open-state and ETA rules as menus and previews.
 * Called by: src/app/api/plan/*, src/domain/groups.ts.
 */
import { eq, inArray } from 'drizzle-orm';
import { dishes, restaurants } from '@/db/schema';
import { normalizeCity } from '@/lib/auth';
import { calculateEtaMinutes, getStaticCityCentroid, isRestaurantOpen } from './eta';
import { sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';
import type { PlannerRestaurant } from './planner';

export async function loadPlanningCatalog(ctx: DomainContext, city: string): Promise<PlannerRestaurant[]> {
  const now = getNow(ctx);
  const rs = await ctx.db.select().from(restaurants).where(eq(restaurants.cityNormalized, normalizeCity(city)));
  if (rs.length === 0) return [];
  const ds = await ctx.db.select().from(dishes).where(inArray(dishes.restaurantId, rs.map((r) => r.id)));
  const byRestaurant = new Map<string, typeof ds>();
  for (const d of ds) byRestaurant.set(d.restaurantId, [...(byRestaurant.get(d.restaurantId) ?? []), d]);
  return rs.map((r) => {
    const userCoords = ctx.profile.lat !== null && ctx.profile.lng !== null
      ? { lat: ctx.profile.lat, lng: ctx.profile.lng }
      : getStaticCityCentroid(r.city) ?? { lat: r.lat, lng: r.lng };
    const eta = calculateEtaMinutes(r.prepTimeMin, { lat: r.lat, lng: r.lng }, userCoords);
    return {
      id: r.id,
      name: sanitizeDisplayName(r.name).clean_name,
      city: r.city,
      cuisine: (r.cuisines ?? []).join(', '),
      rating: r.rating,
      isOpen: isRestaurantOpen(r, now).is_open,
      travelMinutes: eta.travel_min,
      dishes: (byRestaurant.get(r.id) ?? []).map((d) => ({
        id: d.id, name: sanitizeDisplayName(d.name).clean_name, priceInr: d.priceInr, rating: d.rating,
        prepMinutes: d.prepMinutes, spiceLevel: d.spiceLevel, isAvailable: d.isAvailable,
        vegType: d.vegType, isVeg: d.isVeg, isJain: d.isJain, containsEgg: d.containsEgg,
        allergens: d.allergens, tags: d.tags ?? [],
      })),
    };
  });
}
