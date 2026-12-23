import { describe, expect, it } from 'vitest';
import {
  baseDishName, isDessertLike, planMeal, suitsEveryDiner, validatePlanLines,
  type PlannerDish, type PlannerRestaurant, type PlanRequest,
} from '@/domain/planner';
import type { DinerRule } from '@/domain/cart-constraints';

// Deterministic PRNG so generated cases are reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const NAMES = ['Dal Makhani', 'Veg Thali', 'Jeera Rice', 'Jeera Rice (Large)', 'Gulab Jamun', 'Paneer Tikka Salad', 'Egg Fried Rice', 'Butter Chicken', 'Idli Sambar (Combo)'];
function genCatalog(r: () => number, nRest: number, nDish: number): PlannerRestaurant[] {
  return Array.from({ length: nRest }, (_, i) => ({
    id: `R${String(i + 1).padStart(3, '0')}`, name: `Test ${i}`, city: 'Testpur', cuisine: 'North Indian', rating: 4,
    isOpen: r() > 0.15, travelMinutes: 5 + Math.floor(r() * 20),
    dishes: Array.from({ length: nDish }, (_, j) => {
      const veg = r() > 0.4;
      const name = NAMES[Math.floor(r() * NAMES.length)];
      return {
        id: `D${String(i * 10 + j + 1).padStart(4, '0')}`, name, priceInr: 50 + Math.floor(r() * 300),
        rating: Math.round((3 + r() * 2) * 10) / 10, prepMinutes: 5 + Math.floor(r() * 25), spiceLevel: Math.floor(r() * 4),
        isAvailable: r() > 0.1, vegType: veg ? 'veg' : 'nonveg', isVeg: veg, isJain: veg && r() > 0.5, containsEgg: false,
        allergens: r() > 0.1 ? (r() > 0.6 ? ['peanut'] : r() > 0.5 ? ['dairy'] : []) : null, tags: [],
      } satisfies PlannerDish;
    }),
  }));
}

/** Brute force: every non-empty subset of up to `maxDishes` eligible dishes and EVERY quantity split. */
function bruteForce(req: PlanRequest, catalog: PlannerRestaurant[], maxDishes: number, scopeOnly: boolean) {
  const out: Array<{ r: PlannerRestaurant; lines: Array<{ d: PlannerDish; q: number }>; total: number }> = [];
  for (const r of catalog) {
    if (!r.isOpen) continue;
    const ds = r.dishes.filter((d) => d.isAvailable && suitsEveryDiner(d, req.diners)).sort((a, b) => (a.id < b.id ? -1 : 1));
    const rec = (start: number, chosen: PlannerDish[]) => {
      if (chosen.length) {
        const splits = (k: number, left: number): number[][] => (k === 1 ? [[left]] : Array.from({ length: left - k + 1 }, (_, x) => x + 1).flatMap((q) => splits(k - 1, left - q).map((rest) => [q, ...rest])));
        for (const qs of splits(chosen.length, req.portions)) {
          if (scopeOnly && chosen.length === 2 && (Math.abs(qs[0] - qs[1]) > 1 || baseDishName(chosen[0].name) === baseDishName(chosen[1].name))) continue;
          const lines = chosen.map((d, i) => ({ d, q: qs[i] }));
          out.push({ r, lines, total: lines.reduce((s, l) => s + l.d.priceInr * l.q, 0) });
        }
      }
      if (chosen.length === maxDishes) return;
      for (let i = start; i < ds.length; i += 1) rec(i + 1, [...chosen, ds[i]]);
    };
    if (req.portions >= 1) rec(0, []);
  }
  return out.filter((c) => c.lines.length <= req.portions);
}
function objectiveKey(c: { r: PlannerRestaurant; lines: Array<{ d: PlannerDish; q: number }>; total: number }) {
  const eta = Math.max(...c.lines.map((l) => l.d.prepMinutes)) + c.r.travelMinutes;
  return [c.lines.some((l) => isDessertLike(l.d.name)) ? 1 : 0, 0, -new Set(c.lines.map((l) => baseDishName(l.d.name))).size,
    -c.lines.reduce((s, l) => s + l.q * Math.round(l.d.rating * 10), 0), eta, c.total];
}
const cmp = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

const DINER_SETS: DinerRule[][] = [
  [{ diet: 'nonveg', allergens: [] }],
  [{ diet: 'veg', allergens: [] }, { diet: 'nonveg', allergens: ['peanut'] }],
  [{ diet: 'jain', allergens: [] }, { diet: 'veg', allergens: ['dairy'] }],
];

describe('planner vs exhaustive enumeration (generated menus)', () => {
  it('matches the brute-force optimum of the advertised objective and every invariant holds', () => {
    let feasibleCases = 0;
    let infeasibleCases = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const r = rng(seed);
      const catalog = genCatalog(r, 1 + Math.floor(r() * 3), 3 + Math.floor(r() * 4));
      const req: PlanRequest = {
        portions: 1 + Math.floor(r() * 5),
        capInr: r() > 0.15 ? 150 + Math.floor(r() * 1200) : null,
        diners: DINER_SETS[seed % DINER_SETS.length],
      };
      const res = planMeal(req, catalog, 'Testpur');
      const scope = bruteForce(req, catalog, 2, true).filter((c) => req.capInr === null || c.total <= req.capInr);
      if (!res.ok) {
        // "Proven" infeasible must hold against ANY split of up to three dishes, not only the scope.
        if (res.infeasible?.code === 'over_budget_proven') {
          expect(bruteForce(req, catalog, 3, false).filter((c) => c.total <= req.capInr!)).toHaveLength(0);
          expect(res.infeasible.gap_inr).toBeGreaterThan(0);
        }
        expect(scope).toHaveLength(0);
        infeasibleCases += 1;
        continue;
      }
      feasibleCases += 1;
      const best = scope.sort((a, b) => cmp(objectiveKey(a), objectiveKey(b)))[0];
      const p = res.primary!;
      expect(objectiveKey({ r: catalog.find((x) => x.id === p.restaurant_id)!,
        lines: p.lines.map((l) => ({ d: catalog.flatMap((x) => x.dishes).find((d) => d.id === l.dish_id)!, q: l.quantity })),
        total: p.total_inr })).toEqual(objectiveKey(best));

      for (const prop of [p, ...res.alternatives.map((a) => a.proposal)]) {
        const rest = catalog.find((x) => x.id === prop.restaurant_id)!;
        expect(rest.isOpen).toBe(true);
        expect(prop.lines.reduce((s, l) => s + l.quantity, 0)).toBe(req.portions);
        expect(prop.lines.reduce((s, l) => s + l.line_total_inr, 0)).toBe(prop.total_inr);
        if (req.capInr !== null) expect(prop.total_inr).toBeLessThanOrEqual(req.capInr);
        for (const l of prop.lines) {
          const d = rest.dishes.find((x) => x.id === l.dish_id)!;
          expect(d).toBeDefined();
          expect(d.isAvailable).toBe(true);
          expect(suitsEveryDiner(d, req.diners)).toBe(true);
          expect(l.line_total_inr).toBe(d.priceInr * l.quantity);
        }
        expect(prop.eta_minutes).toBe(Math.max(...prop.lines.map((l) => rest.dishes.find((d) => d.id === l.dish_id)!.prepMinutes)) + rest.travelMinutes);
        expect(validatePlanLines(req, catalog, prop.restaurant_id, prop.lines).ok).toBe(true);
      }
      const lower = res.alternatives.find((a) => a.label === 'lower_cost');
      if (lower) expect(lower.proposal.total_inr).toBeLessThan(p.total_inr);
      const earlier = res.alternatives.find((a) => a.label === 'earlier_arrival');
      if (earlier) expect(earlier.proposal.eta_minutes).toBeLessThan(p.eta_minutes);
    }
    expect(feasibleCases).toBeGreaterThan(40);
    expect(infeasibleCases).toBeGreaterThan(5);
  });

  it('is deterministic and independent of diner order and catalog order', () => {
    const catalog = genCatalog(rng(7), 3, 6);
    const req: PlanRequest = { portions: 4, capInr: 900, diners: DINER_SETS[1] };
    const a = planMeal(req, catalog, 'T');
    const b = planMeal({ ...req, diners: [...req.diners].reverse() }, [...catalog].reverse().map((r) => ({ ...r, dishes: [...r.dishes].reverse() })), 'T');
    expect(b).toEqual(a);
  });
});

describe('planner edge cases', () => {
  const dish = (id: string, over: Partial<PlannerDish> = {}): PlannerDish => ({
    id, name: 'Veg Thali', priceInr: 250, rating: 4, prepMinutes: 10, spiceLevel: 1, isAvailable: true,
    vegType: 'veg', isVeg: true, isJain: true, containsEgg: false, allergens: [], tags: [], ...over,
  });
  const rest = (dishes: PlannerDish[], over: Partial<PlannerRestaurant> = {}): PlannerRestaurant => ({
    id: 'R900', name: 'Edge', city: 'Testpur', cuisine: 'North Indian', rating: 4, isOpen: true, travelMinutes: 10, dishes, ...over,
  });
  const veg: DinerRule[] = [{ diet: 'veg', allergens: ['peanut'] }];

  it('accepts a total exactly at the cap and proves ₹1 under it infeasible', () => {
    const cat = [rest([dish('D9001')])];
    expect(planMeal({ portions: 4, capInr: 1000, diners: veg }, cat, 'T').primary?.total_inr).toBe(1000);
    const over = planMeal({ portions: 4, capInr: 999, diners: veg }, cat, 'T');
    expect(over.infeasible).toMatchObject({ code: 'over_budget_proven', gap_inr: 1 });
    expect(over.infeasible && 'cheapest' in over.infeasible && over.infeasible.cheapest.total_inr).toBe(1000);
  });

  it('skips unavailable dishes, closed restaurants and missing allergen data', () => {
    expect(planMeal({ portions: 2, capInr: null, diners: veg }, [rest([dish('D1', { isAvailable: false })])], 'T').infeasible?.code).toBe('no_eligible_dish');
    expect(planMeal({ portions: 2, capInr: null, diners: veg }, [rest([dish('D1')], { isOpen: false })], 'T').infeasible?.code).toBe('no_open_restaurant');
    // Unknown allergen data fails closed for a diner with any allergen exclusion.
    expect(planMeal({ portions: 2, capInr: null, diners: veg }, [rest([dish('D1', { allergens: null })])], 'T').infeasible?.code).toBe('no_eligible_dish');
    expect(planMeal({ portions: 2, capInr: null, diners: [{ diet: 'veg', allergens: [] }] }, [], 'Nowhere').infeasible?.code).toBe('city_not_served');
  });

  it('never assumes egg or meat is fine because one diner allows it', () => {
    const cat = [rest([dish('D1', { vegType: 'egg', containsEgg: true, isVeg: false, isJain: false }), dish('D2', { vegType: 'nonveg', isVeg: false, isJain: false })])];
    const res = planMeal({ portions: 2, capInr: null, diners: [{ diet: 'nonveg', allergens: [] }, { diet: 'veg', allergens: [] }] }, cat, 'T');
    expect(res.infeasible?.code).toBe('no_eligible_dish');
  });

  it('prefers a main over cheaper desserts and labels dessert-only plans', () => {
    const cat = [rest([dish('D1', { name: 'Gulab Jamun', priceInr: 60 }), dish('D2', { name: 'Veg Thali', priceInr: 240 })])];
    const res = planMeal({ portions: 4, capInr: 1000, diners: veg }, cat, 'T');
    expect(res.primary!.lines.map((l) => l.dish_id)).toEqual(['D2']);
    expect(res.primary!.meal_suitability).toBe('no_dessert_like_items');
    // The cheaper dessert plan is NOT offered as an alternative to a main-course plan.
    expect(res.alternatives.find((a) => a.label === 'lower_cost')).toBeUndefined();
    const tight = planMeal({ portions: 4, capInr: 300, diners: veg }, cat, 'T');
    expect(tight.primary!.meal_suitability).toBe('contains_dessert_like_items');
    expect(tight.primary!.reasons.join(' ')).toContain('dessert-like');
  });

  it('groups prefer their current restaurant when a valid plan exists there', () => {
    const a = rest([dish('D1', { rating: 3.0 })], { id: 'R100' });
    const b = rest([dish('D2', { rating: 4.9 })], { id: 'R200' });
    expect(planMeal({ portions: 2, capInr: null, diners: veg }, [a, b], 'T').primary!.restaurant_id).toBe('R200');
    expect(planMeal({ portions: 2, capInr: null, diners: veg, preferRestaurantId: 'R100' }, [a, b], 'T').primary!.restaurant_id).toBe('R100');
    // Not at the cost of meal suitability: a main elsewhere beats a dessert here.
    const c = rest([dish('D3', { name: 'Gulab Jamun' })], { id: 'R300' });
    expect(planMeal({ portions: 2, capInr: null, diners: veg, preferRestaurantId: 'R300' }, [c, b], 'T').primary!.restaurant_id).toBe('R200');
  });

  it('does not count size variants of one dish as variety', () => {
    const cat = [rest([dish('D1', { name: 'Jeera Rice', rating: 4.5 }), dish('D2', { name: 'Jeera Rice (Large)', rating: 4.5 }), dish('D3', { name: 'Dal Makhani', rating: 3.5 })])];
    const res = planMeal({ portions: 4, capInr: null, diners: veg }, cat, 'T');
    expect(res.primary!.lines.map((l) => l.name).sort()).toEqual(['Dal Makhani', expect.stringMatching(/^Jeera Rice/)]);
  });

  it('rejects mismatched restaurants, wrong portion counts and duplicate lines in the validator', () => {
    const cat = [rest([dish('D1'), dish('D2')]), rest([dish('D3')], { id: 'R901' })];
    const req: PlanRequest = { portions: 4, capInr: 1000, diners: veg };
    expect(validatePlanLines(req, cat, 'R900', [{ dish_id: 'D1', quantity: 2 }, { dish_id: 'D3', quantity: 2 }]).problems.join()).toContain('one restaurant per plan');
    expect(validatePlanLines(req, cat, 'R900', [{ dish_id: 'D1', quantity: 3 }]).problems.join()).toContain('3 portions');
    expect(validatePlanLines(req, cat, 'R900', [{ dish_id: 'D1', quantity: 2 }, { dish_id: 'D1', quantity: 2 }]).ok).toBe(false);
    expect(validatePlanLines(req, cat, 'R999', [{ dish_id: 'D1', quantity: 4 }]).ok).toBe(false);
  });

  it('reports per-person averages in paise without float drift', () => {
    const res = planMeal({ portions: 3, capInr: null, diners: veg }, [rest([dish('D1', { priceInr: 100 })])], 'T');
    expect(res.primary!.per_person_paise).toBe(10000);
    const odd = planMeal({ portions: 4, capInr: null, diners: veg }, [rest([dish('D1', { priceInr: 184 }), dish('D2', { priceInr: 231, name: 'Dal Makhani' })])], 'T');
    expect(odd.primary!.total_inr).toBe(830);
    expect(odd.primary!.per_person_paise).toBe(20750);
  });
});
