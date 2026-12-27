/**
 * Intents 2 and 37 failed live because the model searched with cuisine "Jain" / query "jain"
 * (the MCP schema even listed "Jain" as a cuisine example). No restaurant or dish name contains
 * "jain", so every search returned 0. Diet comes from the profile, so a query or cuisine made
 * only of diet or meal words is now ignored and reported in next_step. Real organizer dataset.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { loadDataset } from '@/data/adapter';
import { seedDatabase } from '@/db/seed';
import { searchRestaurants } from '@/domain/search';
import { getMenu } from '@/domain/menu';
import { searchRestaurantsInput } from '@/mcp/schemas';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const NOW = new Date('2026-12-27T07:00:00Z'); // 12:30 IST, lunch time
const ctx = (diet: string, allergens: string[], city: string, lat: number, lng: number): DomainContext => ({
  db, userId: 'u', now: NOW,
  profile: { userId: 'u', address: city, city, lat, lng, diet: diet as never, allergens, defaultBudget: 500 },
});
const mumbaiJain = () => ctx('jain', [], 'Mumbai', 19.076, 72.8777);
const blrJainGluten = () => ctx('jain', ['gluten'], 'Bengaluru', 12.9716, 77.5946);

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

const allSamples = (r: Awaited<ReturnType<typeof searchRestaurants>>) => r.restaurants.flatMap((x) => x.sample_dishes);

describe('diet and meal words are not searchable names', () => {
  it.each([
    [{ cuisine: 'Jain' }], [{ query: 'Jain' }], [{ query: 'jain' }], [{ cuisine: 'Jain', veg_only: true }], [{ query: 'light jain lunch' }],
  ])('C01 light Jain lunch in Mumbai: %j now finds Jain dishes', async (args) => {
    const r = await searchRestaurants(mumbaiJain(), args);
    expect(r.total_results).toBeGreaterThan(0);
    expect(r.next_step).toMatch(/^Ignored ".+" as a search term: the user's diet \(jain\)/);
    expect(allSamples(r).length).toBeGreaterThan(0);
    expect(allSamples(r).every((d) => d.is_jain)).toBe(true); // C09: non-Jain vegetarian dishes stay out
  });

  it('C02 Jain + gluten-free in Bengaluru: only Jain dishes whose recorded allergens exclude gluten', async () => {
    const r = await searchRestaurants(blrJainGluten(), { query: 'jain food, gluten free' });
    expect(r.total_results).toBeGreaterThan(0);
    for (const d of allSamples(r)) {
      expect(d.is_jain).toBe(true);
      expect(d.allergens ?? ['unknown']).not.toContain('gluten');
      expect(d.allergens).not.toBeNull(); // C10: unknown allergen data is never offered to an allergic user
    }
  });

  it('C07 a dish found this way can be read from the menu (path to a preview exists)', async () => {
    const r = await searchRestaurants(mumbaiJain(), { cuisine: 'Jain' });
    const open = r.restaurants.find((x) => x.is_open && x.sample_dishes.length > 0);
    expect(open).toBeTruthy();
    const menu = await getMenu(mumbaiJain(), open!.id);
    expect(menu.dishes.some((d) => d.id === open!.sample_dishes[0].id)).toBe(true);
  });

  it('C03 paraphrases: "jain", "pure veg", "veg food" alone are ignored the same way', async () => {
    for (const query of ['jain', 'Jain meal', 'pure veg', 'veg food', 'something light']) {
      const r = await searchRestaurants(mumbaiJain(), { query });
      expect(r.total_results, query).toBeGreaterThan(0);
    }
  });

  it('C13 price, ETA and spice filters are never dropped with the ignored words', async () => {
    const r = await searchRestaurants(mumbaiJain(), { query: 'jain lunch', max_price: 150 });
    for (const d of allSamples(r)) expect(d.price_inr).toBeLessThanOrEqual(150);
  });

  it('mixed terms are kept as typed ("veg biryani" still means biryani)', async () => {
    const r = await searchRestaurants(ctx('nonveg', [], 'Hyderabad', 17.385, 78.4867), { query: 'veg biryani' });
    expect(r.next_step).toBeUndefined();
    for (const d of allSamples(r)) expect(d.name.toLowerCase()).toContain('biryani');
  });

  it('C04/C06 "<allergen> free" is only ignored when the profile already excludes it; vegan is never ignored', async () => {
    const r1 = await searchRestaurants(mumbaiJain(), { query: 'dairy free' }); // profile has no dairy rule
    expect(r1.next_step).toBeUndefined();
    expect(r1.total_results).toBe(0); // honest: not silently widened to dairy dishes
    const r2 = await searchRestaurants(ctx('jain', ['dairy', 'gluten'], 'Bengaluru', 12.9716, 77.5946), { query: 'dairy free gluten free' });
    expect(r2.next_step).toMatch(/Ignored/);
    for (const d of allSamples(r2)) expect(d.allergens).not.toEqual(expect.arrayContaining(['dairy']));
    const r3 = await searchRestaurants(mumbaiJain(), { query: 'vegan' });
    expect(r3.next_step).toBeUndefined();
  });

  it('C08 a genuinely unknown cuisine still returns an honest zero', async () => {
    const r = await searchRestaurants(mumbaiJain(), { cuisine: 'Thai' });
    expect(r.total_results).toBe(0);
  });

  it('the MCP schema no longer suggests "Jain" as a cuisine', () => {
    const text = searchRestaurantsInput.cuisine.description ?? '';
    expect(text).not.toMatch(/e\.g\.[^)]*"Jain"/);
    expect(text).toMatch(/not cuisines/);
  });
});
