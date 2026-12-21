/**
 * What: Core diet matrix and fail-closed allergen compliance checker.
 * Why: Single source of truth guaranteeing allergen conflicts always block dishes.
 * Called by: src/domain/search.ts, src/domain/menu.ts, src/domain/cart.ts, src/domain/order.ts.
 */

import type { DietType, VegType } from '@/data/types';
import { normalizeAllergenList } from './allergens';

export interface DishForGuard {
  vegType?: VegType;
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
  allergens: string[] | null;
}

export interface ProfileForGuard {
  diet: DietType;
  allergens: string[];
}

export interface ComplianceResult {
  allowed: boolean;
  diet_ok: boolean;
  allergen_ok: boolean;
  blocked_reasons: string[];
  normalized_dish_allergens: string[] | null;
}

/**
 * Pure server-side diet + allergen compliance check.
 * - Diet rules (authoritative `vegType` when provided, else `isVeg`/`containsEgg`):
 *     veg        -> veg_type === 'veg' ONLY
 *     jain       -> veg_type === 'veg' AND jain_friendly === true
 *     eggetarian -> veg_type === 'veg' OR veg_type === 'egg'
 *     nonveg     -> all
 * - Allergen rules (ALWAYS win over diet — e.g. eggetarian + egg allergy blocks egg dishes):
 *     Canonical 7 + synonym normalization (tree_nut singular; "nuts" -> peanut + tree_nut).
 *     Unknown allergens are kept lowercased/trimmed verbatim for exact-match blocking.
 *     FAIL CLOSED: if user has ANY allergen and dish.allergens is null (unknown), BLOCK.
 */
export function checkDishCompliance(
  dish: DishForGuard,
  profile: ProfileForGuard,
): ComplianceResult {
  const blockedReasons: string[] = [];
  const profileAllergens = normalizeAllergenList(profile.allergens);
  const normalizedDishAllergens =
    dish.allergens === null ? null : normalizeAllergenList(dish.allergens);

  const dishContainsEgg =
    dish.vegType === 'egg' ||
    dish.containsEgg ||
    (normalizedDishAllergens !== null && normalizedDishAllergens.includes('egg'));

  if (dishContainsEgg && normalizedDishAllergens && !normalizedDishAllergens.includes('egg')) {
    normalizedDishAllergens.push('egg');
  }

  const effectiveVegType: VegType =
    dish.vegType ?? (dishContainsEgg ? 'egg' : dish.isVeg ? 'veg' : 'nonveg');

  // Strict veg requires veg_type === 'veg' AND no egg allergen/flag.
  const strictlyVeg = effectiveVegType === 'veg' && !dishContainsEgg;

  let dietOk = true;
  switch (profile.diet) {
    case 'veg':
      if (!strictlyVeg) {
        dietOk = false;
        blockedReasons.push(
          dishContainsEgg
            ? 'diet_mismatch: contains egg (profile diet is veg)'
            : 'diet_mismatch: non-vegetarian dish (profile diet is veg)',
        );
      }
      break;
    case 'jain':
      if (!strictlyVeg || !dish.isJain) {
        dietOk = false;
        blockedReasons.push('diet_mismatch: not Jain-friendly (profile diet is jain)');
      }
      break;
    case 'eggetarian':
      if (effectiveVegType !== 'veg' && effectiveVegType !== 'egg') {
        dietOk = false;
        blockedReasons.push('diet_mismatch: contains meat/seafood (profile diet is eggetarian)');
      }
      break;
    case 'nonveg':
      dietOk = true;
      break;
  }

  let allergenOk = true;
  if (profileAllergens.length > 0) {
    if (normalizedDishAllergens === null) {
      // Fail closed: missing allergen metadata is unsafe for allergic users.
      allergenOk = false;
      blockedReasons.push('allergen data unavailable');
    } else {
      const matched = normalizedDishAllergens.filter((a) => profileAllergens.includes(a));
      if (matched.length > 0) {
        allergenOk = false;
        for (const allergen of matched) {
          blockedReasons.push(`allergen_conflict: contains ${allergen}`);
        }
      }
    }
  }

  return {
    allowed: dietOk && allergenOk,
    diet_ok: dietOk,
    allergen_ok: allergenOk,
    blocked_reasons: blockedReasons,
    normalized_dish_allergens: normalizedDishAllergens,
  };
}
