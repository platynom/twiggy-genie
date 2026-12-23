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
