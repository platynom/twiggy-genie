/**
 * What: Pure IST meal-slot classifier and 3-dish compliant suggestion picker.
 * Why: Powers time-of-day suggestions for vague requests like "kuch bhi" or "surprise me".
 * Called by: src/app/api/chat/route.ts, src/app/api/suggestions/route.ts.
 */

import { eq, inArray } from 'drizzle-orm';
import { dishes, restaurants } from '@/db/schema';
import { normalizeCity } from '@/lib/auth';
import {
  calculateEtaMinutes,
  getIstMinutes,
  getStaticCityCentroid,
  isRestaurantOpen,
} from './eta';
import { checkDishCompliance } from './guards';
import { sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';

export type MealSlot = 'breakfast' | 'lunch' | 'snacks' | 'dinner' | 'late_night';

export interface IstMealSlotInfo {
  slot: MealSlot;
  label: string;
  ist_minutes: number;
  preferred_keywords: string[];
}

export interface TimeOfDaySuggestion {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  price_inr: number;
  spice_level: number;
  eta_minutes: number;
  reason: string;
}

/** One kind of dish ("Masala Dosa", whatever the size) and whether this user can order it now. */
export interface MenuAvailability {
  dish: string;
  /** Lowest price among dishes this user can order right now; null when there are none. */
  from_inr: number | null;
  /** The dish and restaurant that price belongs to. */
  dish_id: string | null;
  dish_name: string | null;
  restaurant_name: string | null;
  /** Why it cannot be ordered: closed or sold out everywhere, or blocked by the user's own profile. */
  reason: 'closed_or_sold_out' | 'not_for_profile' | null;
}

/**
 * Pure IST time-of-day classifier (injectable Date for deterministic unit tests):
 *   05:00–10:59 -> breakfast
 *   11:00–15:29 -> lunch
 *   15:30–18:59 -> snacks
 *   19:00–22:59 -> dinner
 *   23:00–04:59 -> late_night
 */
export function getIstMealSlot(now: Date): IstMealSlotInfo {
  const m = getIstMinutes(now);
  if (m >= 5 * 60 && m < 11 * 60) {
    return {
      slot: 'breakfast',
      label: 'Breakfast',
      ist_minutes: m,
      preferred_keywords: ['breakfast', 'tiffin', 'idli', 'dosa', 'coffee', 'croissant', 'toast', 'smoothie'],
    };
  }
  if (m >= 11 * 60 && m < 15 * 60 + 30) {
    return {
      slot: 'lunch',
      label: 'Lunch',
      ist_minutes: m,
      preferred_keywords: ['thali', 'biryani', 'rice', 'bowl', 'rajma', 'chole', 'khichdi', 'dal'],
    };
  }
  if (m >= 15 * 60 + 30 && m < 19 * 60) {
    return {
      slot: 'snacks',
      label: 'Evening Snacks',
      ist_minutes: m,
      preferred_keywords: ['snacks', 'snack', 'street-food', 'vada', 'pav', 'dimsum', 'wrap', 'beverage', 'starter', 'coffee'],
    };
  }
  if (m >= 19 * 60 && m < 23 * 60) {
    return {
      slot: 'dinner',
      label: 'Dinner',
      ist_minutes: m,
      preferred_keywords: ['mains', 'curry', 'paneer', 'dal', 'biryani', 'thali', 'pasta', 'chicken'],
    };
  }
  return {
    slot: 'late_night',
    label: 'Late Night',
    ist_minutes: m,
    preferred_keywords: ['bowls', 'bowl', 'noodles', 'soup', 'rice', 'wrap', 'roll', 'pizza'],
  };
}

/**
 * Returns up to `limit` (default 3) compliant, currently-open suggestions
 * ranked for the current IST meal slot.
 */
export async function getTimeOfDaySuggestions(
  ctx: DomainContext,
  limit = 3,
): Promise<{ slot: MealSlot; label: string; suggestions: TimeOfDaySuggestion[]; menu: MenuAvailability[] }> {
  const now = getNow(ctx);
  const slotInfo = getIstMealSlot(now);
  const cityNorm = normalizeCity(ctx.profile.city);

  const restRows = await ctx.db
    .select()
    .from(restaurants)
    .where(eq(restaurants.cityNormalized, cityNorm));

  const openRests = restRows.filter((r) => isRestaurantOpen(r, now).is_open);
  if (restRows.length === 0) {
    return { slot: slotInfo.slot, label: slotInfo.label, suggestions: [], menu: [] };
  }

  const restMap = new Map(openRests.map((r) => [r.id, r]));
  const restIds = restRows.map((r) => r.id);
  const dishRows = await ctx.db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restIds));

  const userCoords =
    ctx.profile.lat !== null && ctx.profile.lng !== null
      ? { lat: ctx.profile.lat, lng: ctx.profile.lng }
      : getStaticCityCentroid(ctx.profile.city) ?? {
          lat: restRows[0].lat,
          lng: restRows[0].lng,
        };

  const candidates: Array<{ item: TimeOfDaySuggestion; score: number }> = [];

  const menu = new Map<string, MenuAvailability>();

  for (const d of dishRows) {
    const kind = sanitizeDisplayName(d.name).clean_name.replace(/\s*\(.*$/, '');
    const entry: MenuAvailability = menu.get(kind) ?? { dish: kind, from_inr: null, dish_id: null, dish_name: null, restaurant_name: null, reason: 'closed_or_sold_out' };
    menu.set(kind, entry);
    if (!d.isAvailable || !restMap.has(d.restaurantId)) continue;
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
    if (!compliance.allowed) {
      if (entry.from_inr === null) entry.reason = 'not_for_profile';
      continue;
    }

    const r = restMap.get(d.restaurantId);
    if (!r) continue;
    if (entry.from_inr === null || d.priceInr < entry.from_inr) {
      Object.assign(entry, { from_inr: d.priceInr, dish_id: d.id, dish_name: sanitizeDisplayName(d.name).clean_name, restaurant_name: sanitizeDisplayName(r.name).clean_name, reason: null });
    }

    const haystack = `${d.name} ${d.category} ${d.tags.join(' ')}`.toLowerCase();
    let score = r.rating;
    let matchedKeyword: string | null = null;
    for (const kw of slotInfo.preferred_keywords) {
      if (haystack.includes(kw)) {
        score += 5;
        if (!matchedKeyword) matchedKeyword = kw;
      }
    }
    if (d.priceInr <= ctx.profile.defaultBudget) {
      score += 2;
    }

    const eta = calculateEtaMinutes(d.prepMinutes, { lat: r.lat, lng: r.lng }, userCoords);
    candidates.push({
      score,
      item: {
        dish_id: d.id,
        dish_name: sanitizeDisplayName(d.name).clean_name,
        restaurant_id: r.id,
        restaurant_name: sanitizeDisplayName(r.name).clean_name,
        price_inr: d.priceInr,
        spice_level: d.spiceLevel,
        eta_minutes: eta.eta_minutes,
        reason: matchedKeyword
          ? `Great for ${slotInfo.label} (${matchedKeyword}) · safe for ${ctx.profile.diet}`
          : `Popular open option for ${slotInfo.label} · safe for ${ctx.profile.diet}`,
      },
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.item.price_inr - b.item.price_inr);
  // Diversify across restaurants when possible.
  const picked: TimeOfDaySuggestion[] = [];
  const seenRests = new Set<string>();
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!seenRests.has(c.item.restaurant_id)) {
      picked.push(c.item);
      seenRests.add(c.item.restaurant_id);
    }
  }
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!picked.some((p) => p.dish_id === c.item.dish_id)) {
      picked.push(c.item);
    }
  }

  return { slot: slotInfo.slot, label: slotInfo.label, suggestions: picked, menu: [...menu.values()] };
}
