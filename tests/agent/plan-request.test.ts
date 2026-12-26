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

// Planner-language review (25 Dec 2026): labels with punctuation, every canonical allergen and its
// aliases, negated cuisines, meat exclusions, and unverifiable names alongside checkable ones.
describe('restriction phrasing variants', () => {
  const P = 'Plan dinner for 4 people, ';
  const ALIASES: Array<[string, string]> = [
    ['dairy', 'dairy'], ['milk', 'dairy'], ['paneer', 'dairy'], ['lactose', 'dairy'],
    ['gluten', 'gluten'], ['wheat', 'gluten'],
    ['soy', 'soy'], ['soya', 'soy'],
    ['peanut', 'peanut'], ['peanuts', 'peanut'], ['groundnut', 'peanut'],
    ['tree nuts', 'tree_nut'], ['tree-nut', 'tree_nut'], ['tree_nuts', 'tree_nut'], ['cashew', 'tree_nut'],
    ['egg', 'egg'], ['eggs', 'egg'],
    ['shellfish', 'shellfish'], ['shrimp', 'shellfish'], ['prawn', 'shellfish'],
  ];
  const FORMS = ['allergy: X', 'Allergy : X', 'allergies: X', 'allergy - X', 'allergy to X', 'allergic to X', 'X allergy', 'no X', 'without X', 'avoid X', 'bina X'];
  const cases = ALIASES.flatMap(([alias, canon]) => FORMS.map((f) => [f.replace('X', alias), canon] as const));
  it.each(cases)('"%s" → %s', (phrase, canon) => {
    const r = parsePlanRequest(P + phrase)!;
    expect(r.extraDiners.flatMap((d) => d.allergens)).toEqual([canon]);
    expect(r.unrecognizedAllergens).toEqual([]);
    expect(r.cuisine).toBeNull();
  });

  it('"nuts" still means peanut and tree nut; -free forms and intolerance work', () => {
    const all = (m: string) => [...new Set(parsePlanRequest(P + m)!.extraDiners.flatMap((d) => d.allergens))].sort();
    expect(all('allergy: nuts')).toEqual(['peanut', 'tree_nut']);
    expect(all('dairy-free')).toEqual(['dairy']);
    expect(all('dairy free')).toEqual(['dairy']);
    expect(all('lactose intolerant')).toEqual(['dairy']);
    expect(all('allergy: dairy and soy')).toEqual(['dairy', 'soy']);
    expect(all('allergies: peanuts, dairy')).toEqual(['dairy', 'peanut']);
    expect(all('allergic to peanuts, dairy and eggs')).toEqual(['dairy', 'egg', 'peanut']);
    expect(all('peanut and tree nut allergy')).toEqual(['peanut', 'tree_nut']);
    expect(all('dairy aur peanut allergy')).toEqual(['dairy', 'peanut']);
    expect(all('no shellfish and no gluten')).toEqual(['gluten', 'shellfish']);
    expect(all('dairy allergy and no shellfish')).toEqual(['dairy', 'shellfish']);
  });

  it.each([
    ['allergic to fish', ['fish'], ['fish']],
    ['no seafood', ['seafood'], ['fish', 'shellfish']],
    ['without seafood', ['seafood'], ['fish', 'shellfish']],
    ['avoid seafood', ['seafood'], ['fish', 'shellfish']],
    ['anything except seafood', ['seafood'], ['fish', 'shellfish']],
    ['seafood nahi chahiye', ['seafood'], ['fish', 'shellfish']],
    ['allergic to seafood and dairy', ['seafood'], ['dairy', 'fish', 'shellfish']],
    ['fish and dairy allergy', ['fish'], ['dairy', 'fish']],
    ['allergic to fish, milk and peanuts', ['fish'], ['dairy', 'fish', 'peanut']],
    ['allergic to seafood, soy and gluten', ['seafood'], ['fish', 'gluten', 'shellfish', 'soy']],
    ['no seafood or dairy', ['seafood'], ['dairy', 'fish', 'shellfish']],
    ['no dairy or seafood', ['seafood'], ['dairy', 'fish', 'shellfish']],
    ['peanut allergy and no seafood', ['seafood'], ['fish', 'peanut', 'shellfish']],
    ['allergic to kiwi and dairy', ['kiwi'], ['dairy', 'kiwi']],
  ])('unverifiable names never erase checkable ones: "%s"', (phrase, unknown, enforced) => {
    const r = parsePlanRequest(P + phrase)!;
    expect(r.unrecognizedAllergens).toEqual(unknown);
    expect([...new Set(r.extraDiners.flatMap((d) => d.allergens))].sort()).toEqual(enforced);
    expect(r.cuisine).toBeNull(); // a restricted "seafood" is never a seafood request
  });

  it('positive cuisine survives; negated cuisine is never positive', () => {
    expect(parsePlanRequest('Seafood dinner for four')!.cuisine).toBe('seafood');
    expect(parsePlanRequest(P + 'south indian, no peanuts')!.cuisine).toBe('south indian');
    const mixed = parsePlanRequest('Plan dinner for four, no seafood, North Indian preferred')!;
    expect(mixed.cuisine).toBe('north indian');
    expect(mixed.unrecognizedAllergens).toEqual(['seafood']);
    const noChinese = parsePlanRequest('Plan dinner for four, no Chinese food')!;
    expect(noChinese.cuisine).toBeNull();
    expect(noChinese.excludedCuisines).toEqual(['chinese']);
    expect(noChinese.unrecognizedAllergens).toEqual([]);
  });

  it('meat exclusions use the catalog diet marking; negated words are not requests', () => {
    expect(parsePlanRequest(P + 'no meat')!.extraDiners).toEqual([{ diet: 'eggetarian', allergens: [] }]);
    expect(parsePlanRequest(P + 'no non-veg')!.extraDiners).toEqual([{ diet: 'veg', allergens: [] }]);
    for (const m of ['not vegetarian', 'not too spicy', 'no budget limit', 'north indian preferred']) {
      const r = parsePlanRequest(P + m)!;
      expect(r.extraDiners, m).toEqual([]);
      expect(r.unrecognizedAllergens, m).toEqual([]);
      expect(r.capInr, m).toBeNull();
    }
    expect(parsePlanRequest(P + 'allergic to chicken')!.unrecognizedAllergens).toEqual(['chicken']);
  });

  it('budget, time and counts stay separate around restrictions', () => {
    const r = parsePlanRequest(P + 'no seafood, no dairy, under ₹1,000')!;
    expect(r.capInr).toBe(1000);
    const h = parsePlanRequest('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy')!;
    expect(h.capInr).toBe(1000);
    expect(h.extraDiners).toEqual([{ diet: 'jain', allergens: [] }, { diet: 'nonveg', allergens: ['peanut'] }]);
    const k = parsePlanRequest(P + 'kam spicy, ₹800 ke andar')!;
    expect([k.capInr, k.maxSpice]).toEqual([800, 1]);
    const t = parsePlanRequest(P + 'allergy: dairy, within 30 minutes and below ₹500')!;
    expect([t.capInr, t.maxEtaMinutes, t.extraDiners.flatMap((d) => d.allergens)]).toEqual([500, 30, ['dairy']]);
    const v = parsePlanRequest('dinner for 4, two vegetarians and one person allergic to dairy')!;
    expect(v.extraDiners.map((d) => d.diet)).toEqual(['veg', 'veg', 'nonveg']);
  });
});

// Planner coverage review (25 Dec 2026): negative dietary clauses and vegan.
describe('negative dietary clauses and vegan', () => {
  const P = 'Plan dinner for 4 people, ';
  const CLAUSES = ['one diner cannot have X', "someone can't have X", 'one can\u2019t eat X', 'one guest cannot eat X', 'one must avoid X',
    'one must not have X', "she doesn't eat X", 'he does not eat X', 'one can not have X', 'X-free for one'];
  const ITEMS: Array<[string, string[]]> = [['dairy', ['dairy']], ['milk', ['dairy']], ['gluten', ['gluten']], ['peanuts', ['peanut']], ['tree nuts', ['tree_nut']], ['eggs', ['egg']], ['soy', ['soy']], ['prawns', ['shellfish']]];
  const cases = CLAUSES.flatMap((c) => ITEMS.map(([item, canon]) => [c.replace('X', item), canon] as const))
    .filter(([phrase]) => !/^\w+ \w+-free/.test(phrase)); // "tree nuts-free" is not a real phrasing
  it.each(cases)('"%s" → %j', (phrase, canon) => {
    const r = parsePlanRequest(P + phrase)!;
    expect([...new Set(r.extraDiners.flatMap((d) => d.allergens))].sort()).toEqual(canon);
    expect(r.unrecognizedAllergens).toEqual([]);
  });

  it('mixed lists keep every item; unknown items are reported, never dropped', () => {
    const r = parsePlanRequest(P + "one can't have peanuts, dairy or kiwi")!;
    expect([...new Set(r.extraDiners.flatMap((d) => d.allergens))].sort()).toEqual(['dairy', 'kiwi', 'peanut']);
    expect(r.unrecognizedAllergens).toEqual(['kiwi']);
    const long = parsePlanRequest(P + 'one cannot have anything deep fried')!;
    expect(long.unrecognizedAllergens).toEqual(['anything deep fried']);
    expect(parsePlanRequest(P + 'cannot have meat')!.extraDiners).toEqual([{ diet: 'eggetarian', allergens: [] }]);
    expect(parsePlanRequest(P + "can't have dairy, south indian")!.cuisine).toBe('south indian');
    expect(parsePlanRequest(P + "can't wait, starving")!.extraDiners).toEqual([]);
  });

  it.each(['one vegan', 'two vegans', 'one is Vegan', 'a vegan diner', 'one vegan, one allergic to dairy'])('vegan is never planned as plain veg: "%s"', (phrase) => {
    const r = parsePlanRequest(P + phrase)!;
    expect(r.unrecognizedAllergens).toContain('vegan');
    expect(r.extraDiners.some((d) => d.allergens.includes('vegan'))).toBe(true);
  });
  it.each(['not vegan', 'non-vegan food is fine'])('negated vegan adds nothing: "%s"', (phrase) => {
    const r = parsePlanRequest(P + phrase)!;
    expect(r.unrecognizedAllergens).toEqual([]);
    expect(r.extraDiners).toEqual([]);
  });
});

describe('a restricted diner is not the headcount (fix pass, 26 Dec)', () => {
  it.each([
    ['Plan a vegetarian dinner for four under ₹1,600 total. One person cannot have dairy.', 4],
    ['Plan a vegetarian dinner for four under ₹1,600 total.\nOne person cannot have dairy.', 4],
    ['plan dinner for 6, one person can\'t eat peanuts', 6],
    ['Plan a meal for 3 people, one person is jain', 3],
    ['Plan dinner for 4 people under ₹1600, one diner cannot have dairy', 4],
    ['plan dinner for 1 person', 1],
    ['plan a meal for 5 log hai, ek jain', 5],
  ])('%s → %i portions', (msg, n) => {
    expect(parsePlanRequest(msg)?.portions).toBe(n);
  });
  it('the no-dairy diner and the vegetarian rule are both kept', () => {
    const p = parsePlanRequest('Plan a vegetarian dinner for four under ₹1,600 total. One person cannot have dairy.')!;
    expect(p.capInr).toBe(1600);
    expect(p.extraDiners).toEqual(expect.arrayContaining([{ diet: 'veg', allergens: [] }, expect.objectContaining({ allergens: ['dairy'] })]));
  });
});
