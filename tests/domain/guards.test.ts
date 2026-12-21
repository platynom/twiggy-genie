import { describe, expect, it } from 'vitest';
import {
  CANONICAL_ALLERGENS,
  expandAllergen,
  normalizeAllergen,
  normalizeAllergenList,
} from '@/domain/allergens';
import { checkDishCompliance } from '@/domain/guards';

const DISH_VEG = { vegType: 'veg' as const, isVeg: true, isJain: false, containsEgg: false, allergens: [] as string[] };
const DISH_JAIN = { vegType: 'veg' as const, isVeg: true, isJain: true, containsEgg: false, allergens: [] as string[] };
const DISH_EGG = { vegType: 'egg' as const, isVeg: false, isJain: false, containsEgg: true, allergens: ['egg'] };
const DISH_MEAT = { vegType: 'nonveg' as const, isVeg: false, isJain: false, containsEgg: false, allergens: [] as string[] };

describe('diet matrix (4 diets x 4 dish types)', () => {
  it('veg allows only veg/jain dishes, blocks egg and meat', () => {
    const p = { diet: 'veg' as const, allergens: [] };
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
  });

  it('jain allows only veg_type=veg AND jain_friendly=true', () => {
    const p = { diet: 'jain' as const, allergens: [] };
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
    // Non-veg row marked jain_friendly=true must STILL be blocked for Jain users
    expect(
      checkDishCompliance({ ...DISH_MEAT, isJain: true }, p).allowed,
    ).toBe(false);
  });

  it('eggetarian allows veg, jain, and egg, blocks meat', () => {
    const p = { diet: 'eggetarian' as const, allergens: [] };
    expect(checkDishCompliance(DISH_VEG, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_JAIN, p).allowed).toBe(true);
    expect(checkDishCompliance(DISH_EGG, p).allowed).toBe(true);
    expect(checkDishCompliance({ ...DISH_MEAT, allergens: ['egg'] }, p).allowed).toBe(false);
    expect(checkDishCompliance(DISH_MEAT, p).allowed).toBe(false);
  });

  it('allergen ALWAYS wins over diet (eggetarian with egg allergy gets NO egg dishes)', () => {
    const res = checkDishCompliance(DISH_EGG, { diet: 'eggetarian', allergens: ['egg'] });
    expect(res.diet_ok).toBe(true);
    expect(res.allergen_ok).toBe(false);
    expect(res.allowed).toBe(false);
    expect(res.blocked_reasons).toContain('allergen_conflict: contains egg');
  });

  it('nonveg allows all dishes when no allergen conflicts', () => {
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

describe('canonical 7-allergen normalization and fail-closed rules', () => {
  it('exposes the exact 7 canonical real-dataset allergens with singular tree_nut', () => {
    expect([...CANONICAL_ALLERGENS]).toEqual([
      'dairy',
      'gluten',
      'soy',
      'peanut',
      'tree_nut',
      'egg',
      'shellfish',
    ]);
  });

  it('maps every required variant to its canonical token', () => {
    // tree_nut (singular)
    for (const v of ['tree_nut', 'tree_nuts', 'tree nuts', 'tree nut', 'treenut', 'almond', 'cashew', 'walnut', 'pistachio', 'badam', 'kaju', 'pista']) {
      expect(normalizeAllergen(v)).toBe('tree_nut');
    }
    // peanut
    for (const v of ['peanut', 'peanuts', 'groundnut', 'groundnuts', 'moongphali', 'peanut oil']) {
      expect(normalizeAllergen(v)).toBe('peanut');
    }
    // dairy
    for (const v of ['dairy', 'milk', 'lactose', 'paneer', 'cheese', 'butter', 'ghee', 'cream', 'curd', 'yogurt']) {
      expect(normalizeAllergen(v)).toBe('dairy');
    }
    // gluten
    for (const v of ['gluten', 'wheat', 'maida', 'barley', 'rye']) {
      expect(normalizeAllergen(v)).toBe('gluten');
    }
    // egg
    for (const v of ['egg', 'eggs']) {
      expect(normalizeAllergen(v)).toBe('egg');
    }
    // shellfish
    for (const v of ['shellfish', 'prawn', 'prawns', 'shrimp', 'crab', 'lobster']) {
      expect(normalizeAllergen(v)).toBe('shellfish');
    }
    // soy
    for (const v of ['soy', 'soya', 'soybean', 'soy sauce', 'tofu']) {
      expect(normalizeAllergen(v)).toBe('soy');
    }
    expect(normalizeAllergenList(['groundnut', 'PEANUTS', 'cashew', 'almond'])).toEqual([
      'peanut',
      'tree_nut',
    ]);
  });

  it('expands ambiguous "nuts" / "nut" to BOTH peanut AND tree_nut (fail closed)', () => {
    expect(expandAllergen('nuts')).toEqual(['peanut', 'tree_nut']);
    expect(expandAllergen(' Nut ')).toEqual(['peanut', 'tree_nut']);
    expect(normalizeAllergenList(['nuts'])).toEqual(['peanut', 'tree_nut']);

    expect(
      checkDishCompliance({ ...DISH_VEG, allergens: ['peanut'] }, { diet: 'veg', allergens: ['nuts'] }).allowed,
    ).toBe(false);
    expect(
      checkDishCompliance({ ...DISH_VEG, allergens: ['tree_nut'] }, { diet: 'veg', allergens: ['nuts'] }).allowed,
    ).toBe(false);
    expect(
      checkDishCompliance({ ...DISH_VEG, allergens: ['dairy'] }, { diet: 'veg', allergens: ['nuts'] }).allowed,
    ).toBe(true);
  });

  it('keeps unknown allergen strings verbatim and blocks exact matches', () => {
    expect(normalizeAllergen(' Mustard ')).toBe('mustard');
    const blocked = checkDishCompliance(
      { ...DISH_VEG, allergens: ['mustard'] },
      { diet: 'veg', allergens: ['mustard'] },
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.blocked_reasons).toContain('allergen_conflict: contains mustard');

    const allowed = checkDishCompliance(
      { ...DISH_VEG, allergens: ['dairy'] },
      { diet: 'veg', allergens: ['mustard'] },
    );
    expect(allowed.allowed).toBe(true);
  });

  it('blocks groundnut dish for peanut-allergic user', () => {
    const res = checkDishCompliance(
      { ...DISH_VEG, allergens: ['groundnut'] },
      { diet: 'veg', allergens: ['peanut'] },
    );
    expect(res.allowed).toBe(false);
    expect(res.allergen_ok).toBe(false);
    expect(res.blocked_reasons[0]).toContain('peanut');
  });

  it('blocks cashew dish for tree_nut and tree_nuts users', () => {
    for (const allergen of ['tree_nut', 'tree_nuts', 'treenut']) {
      const res = checkDishCompliance(
        { ...DISH_VEG, allergens: ['cashew', 'dairy'] },
        { diet: 'veg', allergens: [allergen] },
      );
      expect(res.allowed).toBe(false);
      expect(res.allergen_ok).toBe(false);
      expect(res.blocked_reasons[0]).toContain('tree_nut');
    }
  });

  it('FAILS CLOSED when dish allergen data is null and user has allergens', () => {
    const res = checkDishCompliance(
      { ...DISH_VEG, allergens: null },
      { diet: 'veg', allergens: ['dairy'] },
    );
    expect(res.allowed).toBe(false);
    expect(res.allergen_ok).toBe(false);
    expect(res.blocked_reasons).toContain('allergen data unavailable');
  });

  it('allows dish with null allergen data when user has NO allergens', () => {
    const res = checkDishCompliance(
      { ...DISH_VEG, allergens: null },
      { diet: 'veg', allergens: [] },
    );
    expect(res.allowed).toBe(true);
    expect(res.allergen_ok).toBe(true);
  });
});

it('blocks egg when the ingredient flag and allergen list disagree', () => {
  expect(checkDishCompliance({
    vegType: 'egg', isVeg: false, containsEgg: true, isJain: false, allergens: [],
  }, { diet: 'nonveg', allergens: ['egg'] }).allergen_ok).toBe(false);
});
