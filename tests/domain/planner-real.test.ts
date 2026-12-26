import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { planMeal, suitsEveryDiner, validatePlanLines, type PlanRequest } from '@/domain/planner';
import { loadPlanningCatalog } from '@/domain/planner-catalog';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const LUNCH = new Date('2026-12-21T07:00:00Z'); // 12:30 IST
const NIGHT = new Date('2026-12-20T21:30:00Z'); // 03:00 IST

async function ctxFor(id: string, now = LUNCH): Promise<DomainContext> {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: id, isEvalUser: true }).onConflictDoNothing();
  const profile = { userId: id, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' as const, allergens: [] as string[], defaultBudget: 500 };
  await db.insert(profiles).values(profile).onConflictDoNothing();
  return { db, userId: id, profile, now };
}
const JAIN_PEANUT: PlanRequest['diners'] = [
  { diet: 'veg', allergens: [] },            // owner
  { diet: 'jain', allergens: [] },
  { diet: 'veg', allergens: ['peanut'] },
  { diet: 'veg', allergens: [] },
];

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('planner on the organizer catalog', () => {
  it('fixture: R049 2×D1201 + 2×D1206 = ₹830 is valid for Jain + peanut diners, invalid once dairy is excluded', async () => {
    const catalog = await loadPlanningCatalog(await ctxFor('pr-1'), 'Bengaluru');
    const r049 = catalog.find((r) => r.id === 'R049')!;
    const [rice, paneer] = ['D1201', 'D1206'].map((id) => r049.dishes.find((d) => d.id === id)!);
    expect([rice.name, rice.priceInr, rice.isJain]).toEqual(['Jeera Rice', 184, true]);
    expect([paneer.name, paneer.priceInr, paneer.isJain, paneer.allergens]).toEqual(['Paneer Butter Masala', 231, true, ['dairy']]);
    const lines = [{ dish_id: 'D1201', quantity: 2 }, { dish_id: 'D1206', quantity: 2 }];
    const req: PlanRequest = { portions: 4, capInr: 1000, diners: JAIN_PEANUT };
    expect(validatePlanLines(req, catalog, 'R049', lines)).toEqual({ ok: true, problems: [], total_inr: 830 });
    const dairy = { ...req, diners: [...JAIN_PEANUT, { diet: 'veg' as const, allergens: ['dairy'] }] };
    const check = validatePlanLines(dairy, catalog, 'R049', lines);
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual(['Paneer Butter Masala does not suit every diner.']);
  });

  it('plans four portions under ₹1,000 for Jain + peanut, then drops dairy dishes when a diner excludes dairy', async () => {
    const catalog = await loadPlanningCatalog(await ctxFor('pr-2'), 'Bengaluru');
    const req: PlanRequest = { portions: 4, capInr: 1000, diners: JAIN_PEANUT };
    const res = planMeal(req, catalog, 'Bengaluru');
    expect(res.ok).toBe(true);
    const p = res.primary!;
    expect(p.total_inr).toBeLessThanOrEqual(1000);
    expect(p.lines.reduce((s, l) => s + l.quantity, 0)).toBe(4);
    expect(p.remaining_inr).toBe(1000 - p.total_inr);
    const dishes = catalog.flatMap((r) => r.dishes);
    for (const l of p.lines) expect(suitsEveryDiner(dishes.find((d) => d.id === l.dish_id)!, JAIN_PEANUT)).toBe(true);

    const withDairy = planMeal({ ...req, diners: [...JAIN_PEANUT, { diet: 'veg', allergens: ['dairy'] }] }, catalog, 'Bengaluru');
    for (const prop of [withDairy.primary, ...withDairy.alternatives.map((a) => a.proposal)].filter(Boolean)) {
      for (const l of prop!.lines) expect(dishes.find((d) => d.id === l.dish_id)!.allergens).not.toContain('dairy');
    }
  });

  it('proves an impossible cap with the cheapest safe option and exact gap', async () => {
    const catalog = await loadPlanningCatalog(await ctxFor('pr-3'), 'Bengaluru');
    const res = planMeal({ portions: 4, capInr: 100, diners: JAIN_PEANUT }, catalog, 'Bengaluru');
    expect(res.infeasible?.code).toBe('over_budget_proven');
    if (res.infeasible?.code !== 'over_budget_proven') return;
    const cheapestEligible = Math.min(...catalog.filter((r) => r.isOpen).flatMap((r) => r.dishes)
      .filter((d) => d.isAvailable && suitsEveryDiner(d, JAIN_PEANUT)).map((d) => d.priceInr));
    expect(res.infeasible.cheapest.total_inr).toBe(cheapestEligible * 4);
    expect(res.infeasible.gap_inr).toBe(cheapestEligible * 4 - 100);
  });

  it('reports closed and unserved cities', async () => {
    const night = await loadPlanningCatalog(await ctxFor('pr-4', NIGHT), 'Bengaluru');
    const closed = planMeal({ portions: 2, capInr: 1000, diners: JAIN_PEANUT }, night, 'Bengaluru');
    if (night.every((r) => !r.isOpen)) expect(closed.infeasible?.code).toBe('no_open_restaurant');
    expect(await loadPlanningCatalog(await ctxFor('pr-5'), 'Atlantis')).toEqual([]);
  });

  it('runs on every city of the real catalog; timing recorded (no CI threshold)', async () => {
    const ctx = await ctxFor('pr-6');
    const timings: string[] = [];
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai']) {
      const catalog = await loadPlanningCatalog(ctx, city);
      const t0 = performance.now();
      const res = planMeal({ portions: 6, capInr: 2000, diners: [{ diet: 'nonveg', allergens: [] }] }, catalog, city);
      timings.push(`${city}: ${(performance.now() - t0).toFixed(1)} ms, ${res.stats.candidates_evaluated} candidates`);
      expect(res.stats.restaurants_considered).toBeGreaterThan(0);
    }
    console.log(`[planner timing] node ${process.version}, ${os.cpus().length} CPU, ${os.cpus()[0]?.model ?? 'cpu'}\n  ${timings.join('\n  ')}`);
  });
});
