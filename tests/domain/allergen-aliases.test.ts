import { describe, expect, it } from 'vitest';
import {
  CANONICAL_ALLERGENS,
  allergenKey,
  findUnrecognizedAllergens,
  normalizeAllergenList,
} from '@/domain/allergens';
import { checkDishCompliance } from '@/domain/guards';

// Real dataset rows: R001 D0003 "Rava Upma" (veg, gluten + tree_nut) and D0001 "Mysore Masala Dosa" (veg, none).
const D0003 = { vegType: 'veg' as const, isVeg: true, isJain: false, containsEgg: false, allergens: ['gluten', 'tree_nut'] };
const D0001 = { vegType: 'veg' as const, isVeg: true, isJain: false, containsEgg: false, allergens: [] as string[] };

describe('allergen alias normalisation (C1 regression)', () => {
  it.each([
    // tree_nut: the bypass found in review was hyphenated forms surviving normalisation
    ['tree-nuts', ['tree_nut']], ['tree-nut', ['tree_nut']], ['Tree_Nuts', ['tree_nut']],
    ['TREE NUTS!', ['tree_nut']], ['treenut', ['tree_nut']], ['tree.nuts', ['tree_nut']],
    ['hazel nuts', ['tree_nut']], ['Cashews', ['tree_nut']], ['almnd', ['tree_nut']],
    // peanut
    ['pea-nut', ['peanut']], ['ground nut', ['peanut']], ['Peanuts', ['peanut']], ['peanutt', ['peanut']],
    // ambiguous nuts fail closed to both
    ['nuts', ['peanut', 'tree_nut']], ['Nut', ['peanut', 'tree_nut']],
    // shellfish / seafood
    ['shell fish', ['shellfish']], ['shell-fish', ['shellfish']], ['prawns', ['shellfish']],
    ['shrimps', ['shellfish']], ['sea food', ['fish', 'shellfish']], ['seafood', ['fish', 'shellfish']],
    // dairy
    ['dairy-free', ['dairy']], ['milk products', ['dairy']], ['lactose intolerant', ['dairy']],
    ['Dairy Products', ['dairy']], ['paneer', ['dairy']],
    // gluten / soy / egg
    ['wheat', ['gluten']], ['glutten', ['gluten']], ['gluten-free', ['gluten']],
    ['soya', ['soy']], ['soy-bean', ['soy']], ['Eggs', ['egg']],
  ])('%s -> %j', (raw, expected) => {
    expect(normalizeAllergenList([raw])).toEqual(expected);
  });

  it('maps every canonical label to itself in any spelling of separators and case', () => {
    for (const label of CANONICAL_ALLERGENS) {
      for (const variant of [label, label.toUpperCase(), label.replace('_', '-'), label.replace('_', ' ')]) {
        expect(normalizeAllergenList([variant])).toEqual([label]);
      }
    }
  });

  it('keeps unknown labels (enforced) and reports them as unrecognised', () => {
    expect(normalizeAllergenList(['Mustard'])).toEqual(['mustard']);
    expect(findUnrecognizedAllergens(['mustard', 'tree-nuts', 'sesame'])).toEqual(['mustard']);
    expect(allergenKey(' Tree--Nuts! ')).toBe('tree nuts');
  });

  it('blocks R001 D0003 for a veg user avoiding "tree-nuts" and keeps D0001 eligible', () => {
    const profile = { diet: 'veg' as const, allergens: ['tree-nuts'] };
    const blocked = checkDishCompliance(D0003, profile);
    expect(blocked.allowed).toBe(false);
    expect(blocked.allergen_ok).toBe(false);
    expect(blocked.blocked_reasons.join(' ')).toMatch(/tree_nut/);
    expect(checkDishCompliance(D0001, profile).allowed).toBe(true);
  });

  it('blocks a dish whose allergen data uses a hyphenated alias', () => {
    const dish = { ...D0001, allergens: ['Tree-Nuts'] };
    expect(checkDishCompliance(dish, { diet: 'veg', allergens: ['tree_nut'] }).allowed).toBe(false);
  });
});
