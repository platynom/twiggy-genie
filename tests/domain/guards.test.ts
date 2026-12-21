import { describe, expect, it } from 'vitest';
import { normalizeAllergen, normalizeAllergenList } from '@/domain/allergens';
import { checkDishCompliance } from '@/domain/guards';

const DISH_VEG = { isVeg: true, isJain: false, containsEgg: false, allergens: [] as string[] };
const DISH_JAIN = { isVeg: true, isJain: true, containsEgg: false, allergens: [] as string[] };
const DISH_EGG = { isVeg: false, isJain: false, containsEgg: true, allergens: ['egg'] };
const DISH_MEAT = { isVeg: false, isJain: false, containsEgg: false, allergens: [] as string[] };

describe('diet matrix (4 diets x 4 dish types)', () => {
  it('veg allows only veg/jain dishes, blocks egg and meat', () => {
    const p = { diet: 'veg' as const, allergens: [] };
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
  });

  it('jain allows only jain dishes', () => {
    const p = { diet: 'jain' as const, allergens: [] };
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
  });

  it('eggetarian allows veg, jain, and egg, blocks meat', () => {
    const p = { diet: 'eggetarian' as const, allergens: [] };
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
  });

  it('nonveg allows all dishes', () => {
    const p = { diet: 'nonveg' as const, allergens: [] };
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(true);
  });

  it('derives egg from allergen list even if containsEgg flag is false', () => {
    const res = checkDishCompliance(
      { isVeg: true, isJain: false, containsEgg: false, allergens: ['eggs'] },
      { diet: 'veg', allergens: [] },
    );
    expect(res.allowed).toBe(false);
    expect(res.diet_ok).toBe(false);
  });
});

describe('allergen normalization and fail-closed rule', () => {
  it('normalizes synonyms consistently', () => {
    expect(normalizeAllergen(' Groundnut ')).toBe('peanut');
    expect(normalizeAllergen('CASHEW')).toBe('tree_nuts');
    expect(normalizeAllergen('Badam')).toBe('tree_nuts');
    expect(normalizeAllergen('Paneer')).toBe('dairy');
    expect(normalizeAllergen('Maida')).toBe('gluten');
    expect(normalizeAllergen('Soya')).toBe('soy');
    expect(normalizeAllergen('Prawns')).toBe('shellfish');
    expect(normalizeAllergen('Til')).toBe('sesame');
    expect(normalizeAllergenList(['groundnut', 'PEANUTS', 'cashew', 'almond'])).toEqual([
      'peanut',
      'tree_nuts',
    ]);
  });

  it('blocks groundnut dish for peanut-allergic user', () => {
    const res = checkDishCompliance(
      { isVeg: true, isJain: false, containsEgg: false, allergens: ['groundnut'] },
      { diet: 'veg', allergens: ['peanut'] },
    );
    expect(res.allowed).toBe(false);
    expect(res.allergen_ok).toBe(false);
    expect(res.blocked_reasons[0]).toContain('peanut');
  });

  it('blocks cashew dish for tree_nuts-allergic user', () => {
    const res = checkDishCompliance(
      { isVeg: true, isJain: false, containsEgg: false, allergens: ['cashew', 'dairy'] },
      { diet: 'veg', allergens: ['tree_nuts'] },
    );
    expect(res.allowed).toBe(false);
    expect(res.allergen_ok).toBe(false);
    expect(res.blocked_reasons[0]).toContain('tree_nuts');
  });

  it('FAILS CLOSED when dish allergen data is null and user has allergens', () => {
    const res = checkDishCompliance(
      { isVeg: true, isJain: false, containsEgg: false, allergens: null },
      { diet: 'veg', allergens: ['dairy'] },
    );
    expect(res.allowed).toBe(false);
    expect(res.allergen_ok).toBe(false);
    expect(res.blocked_reasons).toContain('allergen data unavailable');
  });

  it('allows dish with null allergen data when user has NO allergens', () => {
    const res = checkDishCompliance(
      { isVeg: true, isJain: false, containsEgg: false, allergens: null },
      { diet: 'veg', allergens: [] },
    );
    expect(res.allowed).toBe(true);
    expect(res.allergen_ok).toBe(true);
  });
});
