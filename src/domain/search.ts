/**
 * What: Structured restaurant search with plural stemming and automatic profile compliance.
 * Why: Returns compliant_dishes_count, sample_dishes, ETA, and description_policy.
 * Called by: src/mcp/server.ts, src/app/api/restaurants/route.ts.
 */

import { normalizeAllergenList } from './allergens';
import { eq, inArray } from 'drizzle-orm';
import { dishes, restaurants } from '@/db/schema';
import { getValidCities, normalizeCity } from '@/lib/auth';
import { calculateEtaMinutes, getStaticCityCentroid, isRestaurantOpen } from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDescription, sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';

export interface SearchInput {
  city?: string;
  query?: string;
  veg_only?: boolean;
  cuisine?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  spice?: 'mild' | 'medium' | 'spicy' | 'extra_spicy';
}

export interface SearchOptions {
  /**
   * Default `false` (used by MCP): withholds all free-text descriptions so novel
   * prompt injections cannot reach external LLM agents.
   * Only the web UI opts in to plain-text sanitized descriptions.
   */
  includeDescriptions?: boolean;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisines: string[];
  rating: number;
  price_band: number;
  prep_time_min: number;
  eta_minutes: number;
  distance_km: number;
  open_hours: string;
  is_open: boolean;
  next_open_time: string | null;
  compliant_dishes_count: number;
  matching_dishes_count: number;
  min_compliant_price_inr: number | null;
  sample_dishes: Array<{
    id: string;
    name: string;
    veg_type: string;
    price_inr: number;
    prep_minutes: number;
    eta_minutes: number;
    allergens: string[] | null;
    is_jain: boolean;
    rating: number;
    spice_level: number;
    content_flags: string[];
  }>;
  content_flags: string[];
  restaurant_provided_description?: string;
}

function matchesSpice(spiceLevel: number, filter?: SearchInput['spice']): boolean {
  if (!filter) return true;
  switch (filter) {
    case 'mild':
      return spiceLevel <= 1;
    case 'medium':
      return spiceLevel === 2;
    case 'spicy':
      return spiceLevel >= 3;
    case 'extra_spicy':
      return spiceLevel >= 4;
  }
}

export async function searchRestaurants(
  ctx: DomainContext,
  input: SearchInput = {},
  opts?: SearchOptions,
): Promise<{
  description_policy: 'withheld_untrusted_text' | 'sanitized_ui_only';
  city: string;
  applied_diet: string;
  applied_allergens: string[];
  total_results: number;
  restaurants: RestaurantSearchResult[];
  next_step?: string;
}> {
  const includeDescriptions = opts?.includeDescriptions === true;
  const descriptionPolicy = includeDescriptions
    ? ('sanitized_ui_only' as const)
    : ('withheld_untrusted_text' as const);

  const now = getNow(ctx);
  const targetCity = input.city?.trim() ? input.city.trim() : ctx.profile.city;
  const cityNorm = normalizeCity(targetCity);

  const restRows = await ctx.db
    .select()
    .from(restaurants)
    .where(eq(restaurants.cityNormalized, cityNorm));

  if (restRows.length === 0) {
    const servedCities = (await getValidCities(ctx.db)).map(({ city }) => city);
    return {
      description_policy: descriptionPolicy,
      city: targetCity,
      applied_diet: ctx.profile.diet,
      applied_allergens: ctx.profile.allergens,
      total_results: 0,
      restaurants: [],
      next_step: servedCities.length
        ? 'Choose a served city: ' + servedCities.join(', ') + '.'
        : 'Check back when restaurants are available.',
    };
  }

  const restIds = restRows.map((r) => r.id);
  const dishRows = await ctx.db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restIds));

  const dishesByRest = new Map<string, Array<typeof dishes.$inferSelect>>();
  for (const d of dishRows) {
    const arr = dishesByRest.get(d.restaurantId) ?? [];
    arr.push(d);
    dishesByRest.set(d.restaurantId, arr);
  }

  const userCoords =
    ctx.profile.lat !== null && ctx.profile.lng !== null
      ? { lat: ctx.profile.lat, lng: ctx.profile.lng }
      : getStaticCityCentroid(targetCity) ?? {
          lat: restRows.reduce((s, r) => s + r.lat, 0) / restRows.length,
          lng: restRows.reduce((s, r) => s + r.lng, 0) / restRows.length,
        };

  // A query or cuisine made only of diet or meal words ("jain", "jain food", "light lunch",
  // "gluten free") matches no restaurant or dish name, so every result was filtered out. The
  // profile already applies the diet and allergens, so such a term is ignored and reported in
  // next_step. Mixed terms ("veg biryani") are kept as typed.
  const ignoredTerms: string[] = [];
  const keepTerm = (raw: string | undefined): string => {
    const value = raw?.trim().toLowerCase() ?? '';
    // "<allergen> free" is only redundant when the profile already excludes that allergen.
    const freeOf = [...value.matchAll(/([a-z_]+)[-\s]free\b/g)].flatMap((m) => normalizeAllergenList([m[1]]));
    if (freeOf.some((a) => !ctx.profile.allergens.includes(a))) return value;
    if (value && value.replace(DIET_OR_MEAL_WORDS, ' ').replace(/[^\p{L}\p{N}]+/gu, '') === '') {
      ignoredTerms.push(raw!.trim());
      return '';
    }
    return value;
  };
  const q = keepTerm(input.query);
  const qTokens = q.split(/\s+/)
    .filter(Boolean)
    .map((t) => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
  const cuisineFilter = keepTerm(input.cuisine);

  const results: RestaurantSearchResult[] = [];

  for (const r of restRows) {
    if (input.min_rating !== undefined && r.rating < input.min_rating) continue;

    if (
      cuisineFilter &&
      !r.cuisines.some((c) => c.toLowerCase().includes(cuisineFilter))
    ) {
      continue;
    }

    const restDishes = dishesByRest.get(r.id) ?? [];
    const compliantDishes = restDishes.filter(
      (d) =>
        d.isAvailable &&
        checkDishCompliance(
          {
            vegType: (d.vegType as 'veg' | 'egg' | 'nonveg') ?? undefined,
            isVeg: d.isVeg,
            isJain: d.isJain,
            containsEgg: d.containsEgg,
            allergens: d.allergens,
          },
          ctx.profile,
        ).allowed,
    );

    const restHaystack = `${r.name} ${r.cuisines.join(' ')}`.toLowerCase();
    const restTextMatchesQuery = !q || restHaystack.includes(q);

    // Travel is constant for one restaurant. Match each dish using its own prep time.
    const travel = calculateEtaMinutes(0, r, userCoords);
    const matchingDishes = compliantDishes.filter((d) => {
      if (input.veg_only && (d.vegType !== 'veg' || d.containsEgg || d.allergens?.includes('egg'))) return false;
      if (input.max_eta_minutes !== undefined && d.prepMinutes + travel.travel_min > input.max_eta_minutes) return false;
      if (input.max_price !== undefined && d.priceInr > input.max_price) return false;
      if (!matchesSpice(d.spiceLevel, input.spice)) return false;
      if (!q || restTextMatchesQuery) return true;
      const dishHaystack = `${restHaystack} ${d.name} ${d.tags.join(' ')} ${d.category}`.toLowerCase();
      return dishHaystack.includes(q) || qTokens.every((t) => dishHaystack.includes(t));
    });

    const hasDishFilter =
      Boolean(q) || input.veg_only || input.max_eta_minutes !== undefined || input.max_price !== undefined || input.spice !== undefined;

    if (hasDishFilter && matchingDishes.length === 0) {
      continue;
    }

    // Search ETA uses the fastest-prep matching compliant dish (or restaurant fallback).
    const prepBasis =
      matchingDishes.length > 0
        ? Math.min(...matchingDishes.map((d) => d.prepMinutes))
        : compliantDishes.length > 0
          ? Math.min(...compliantDishes.map((d) => d.prepMinutes))
          : r.prepTimeMin;
    const eta = calculateEtaMinutes(prepBasis, { lat: r.lat, lng: r.lng }, userCoords);
    if (input.max_eta_minutes !== undefined && eta.eta_minutes > input.max_eta_minutes) {
      continue;
    }

    matchingDishes.sort((a, b) =>
      b.rating - a.rating || a.priceInr - b.priceInr || a.prepMinutes - b.prepMinutes || a.id.localeCompare(b.id),
    );
    const openStatus = isRestaurantOpen(r, now);
    const cleanName = sanitizeDisplayName(r.name);
    const sanitizedDesc = sanitizeDescription(r.description);

    const minPrice =
      compliantDishes.length > 0
        ? Math.min(...compliantDishes.map((d) => d.priceInr))
        : null;

    const mergedFlags = new Set<string>(cleanName.content_flags);
    if (includeDescriptions) {
      for (const f of sanitizedDesc.content_flags) mergedFlags.add(f);
    }

    const entry: RestaurantSearchResult = {
      id: r.id,
      name: cleanName.clean_name,
      city: r.city,
      cuisines: r.cuisines,
      rating: r.rating,
      price_band: r.priceBand,
      prep_time_min: prepBasis,
      eta_minutes: eta.eta_minutes,
      distance_km: eta.distance_km,
      open_hours: openStatus.open_hours,
      is_open: openStatus.is_open,
      next_open_time: openStatus.next_open_time,
      compliant_dishes_count: compliantDishes.length,
      matching_dishes_count: matchingDishes.length,
      min_compliant_price_inr: minPrice,
      sample_dishes: matchingDishes.slice(0, 5).map((d) => {
        const dn = sanitizeDisplayName(d.name);
        return {
          id: d.id,
          name: dn.clean_name,
          veg_type: d.vegType,
          price_inr: d.priceInr,
          prep_minutes: d.prepMinutes,
          eta_minutes: d.prepMinutes + travel.travel_min,
          allergens: d.allergens,
          is_jain: d.isJain,
          rating: d.rating,
          spice_level: d.spiceLevel,
          content_flags: dn.content_flags,
        };
      }),
      content_flags: Array.from(mergedFlags).sort(),
    };

    if (includeDescriptions) {
      entry.restaurant_provided_description = sanitizedDesc.untrusted_description;
    }

    results.push(entry);
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    return b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.id.localeCompare(b.id);
  });

  return {
    description_policy: descriptionPolicy,
    city: restRows[0].city,
    applied_diet: ctx.profile.diet,
    applied_allergens: ctx.profile.allergens,
    total_results: results.length,
    restaurants: results,
    ...(ignoredTerms.length ? { next_step:
      `Ignored ${ignoredTerms.map((t) => `"${t}"`).join(' and ')} as a search term: the user's diet (${ctx.profile.diet}) and allergens ` +
      `(${ctx.profile.allergens.join(', ') || 'none'}) are applied to every result automatically. Search by dish or cuisine instead.` } : {}),
  };
}

// Diet labels, "<allergen> free", and meal or mood words that never appear in catalog names.
const DIET_OR_MEAL_WORDS = new RegExp(
  '\\b(?:pure\\s+veg|vegetarian|veggie|veg|non[-\\s]?veg(?:etarian)?|jain|eggetarian|satvik|sattvik|' +
  '[a-z_]+[-\\s]free|light|lunch|dinner|breakfast|food|foods|meal|meals|something|nice|good|tasty|option|options|dishes|dish|and|or|with)\\b',
  'giu',
);
