import { describe, expect, it } from 'vitest';
import { looksLikePlanRequest, parsePlanRequest } from '@/agent/plan-request';

describe('parsePlanRequest', () => {
  it('parses the Hinglish example', () => {
    expect(parsePlanRequest('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy')).toMatchObject({
      portions: 4, capInr: 1000, extraDiners: [{ diet: 'jain', allergens: [] }, { diet: 'nonveg', allergens: ['peanut'] }],
      unrecognizedAllergens: [],
    });
  });

  it('parses the English user story', () => {
    expect(parsePlanRequest('Feed four people under ₹1,000 in Bengaluru, including one Jain diner and one person allergic to peanuts')).toMatchObject({
      portions: 4, capInr: 1000, extraDiners: [{ diet: 'jain' }, { allergens: ['peanut'] }],
    });
  });

  it.each([
    ['dinner for 6 of us within 1500, two vegetarians, no gluten', { portions: 6, capInr: 1500, extraDiners: [{ diet: 'veg' }, { diet: 'veg' }, { allergens: ['gluten'] }] }],
    ['plan a meal for 3 people, mild, south indian, within 40 minutes', { portions: 3, capInr: null, cuisine: 'south indian', maxSpice: 1, maxEtaMinutes: 40 }],
    ['group of 5, non-veg is fine, budget 2000', { portions: 5, capInr: 2000, extraDiners: [] }],
    ['plan a meal', { portions: null }],
    ['teen log, 900 tak, sab veg', { portions: 3, capInr: 900, extraDiners: [{ diet: 'veg' }] }],
  ])('%s', (msg, expected) => {
    expect(parsePlanRequest(msg)).toMatchObject(expected);
  });

  it('reports allergy words it cannot map instead of dropping them silently', () => {
    expect(parsePlanRequest('4 people, one has a kiwi allergy')?.unrecognizedAllergens).toEqual(['kiwi']);
  });

  it.each([
    'make it two', 'two dosas', 'add 2 paneer biryanis', 'yes', 'haan', 'yes, confirm ₹2401',
    'find spicy veg dinner under ₹400', 'kuch spicy veg under 300 chahiye', 'track my order',
    'cancel order ord-123', 'make it 4', 'order my usual', 'preview order', 'show me 4 restaurants',
    'where is my order for 4 people', 'I want 3 masala dosas',
  ])('does not route %j to the planner', (msg) => {
    expect(looksLikePlanRequest(msg)).toBe(false);
    expect(parsePlanRequest(msg)).toBeNull();
  });
});

describe('every stated allergy is captured (final review)', () => {
  const cases: Array<[string, string[]]> = [
    ['Feed four people under ₹1000, allergic to peanuts and dairy', ['dairy', 'peanut']],
    ['Plan dinner for 4 people, no peanuts or dairy', ['dairy', 'peanut']],
    ['dinner for 3 people, allergic to peanuts, soy and dairy within 45 minutes', ['dairy', 'peanut', 'soy']],
    ['4 people, no peanuts, no dairy, no egg under ₹900', ['dairy', 'egg', 'peanut']],
    ['5 log, peanut aur dairy se allergy, 1000 tak', ['dairy', 'peanut']],
    ['feed 4 people, one person has peanut and dairy allergies, budget 1200', ['dairy', 'peanut']],
    ['plan a meal for 4 people, nut-free and dairy-free', ['dairy', 'peanut', 'tree_nut']],
    ['meal for 2, allergic to tree nuts or shell fish', ['shellfish', 'tree_nut']],
    ['6 people bina dairy aur gluten ke, under 2000', ['dairy', 'gluten']],
    ['4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy', ['peanut']],
  ];
  it.each(cases)('%s', (msg, expected) => {
    const r = parsePlanRequest(msg)!;
    expect(r).not.toBeNull();
    const all = [...new Set(r.extraDiners.flatMap((d) => d.allergens))].sort();
    expect(all).toEqual(expected);
    expect(r.unrecognizedAllergens).toEqual([]);
  });

  it.each([
    ['4 people, allergic to sesame and dairy', 'sesame'],
    ['dinner for 3 people, kiwi allergy', 'kiwi'],
    ['plan a meal for 4 people, no mustard or peanuts', 'mustard'],
  ])('unsupported names are reported so the planner asks first: %s', (msg, name) => {
    const r = parsePlanRequest(msg)!;
    expect(r.unrecognizedAllergens).toContain(name);
  });

  it('non-food "no" phrases are not allergies', () => {
    expect(parsePlanRequest('dinner for 4 people, no spicy food, no rush')!.unrecognizedAllergens).toEqual([]);
  });
});

it('the checkable allergen list matches exactly what the organizer catalog records', async () => {
  const { loadDataset } = await import('@/data/adapter');
  const { isCatalogCheckable } = await import('@/domain/allergens');
  const recorded = [...new Set(loadDataset('real').dishes.flatMap((d) => d.allergens ?? []))].sort();
  expect(recorded.every(isCatalogCheckable)).toBe(true);
  for (const a of ['sesame', 'fish', 'kiwi']) expect(isCatalogCheckable(a)).toBe(false);
});
