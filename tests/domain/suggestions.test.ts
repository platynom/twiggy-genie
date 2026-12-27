import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { seedDatabase } from '@/db/seed';
import { getIstMealSlot, getTimeOfDaySuggestions } from '@/domain/suggestions';

let handle: DbHandle;
let db: AppDb;

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('synthetic'));
});

afterAll(async () => {
  await handle.close();
});

describe('IST time-of-day suggestions', () => {
  it('classifies all 5 IST meal slots accurately', () => {
    // IST = UTC + 05:30
    expect(getIstMealSlot(new Date('2026-12-21T02:30:00Z')).slot).toBe('breakfast'); // 08:00 IST
    expect(getIstMealSlot(new Date('2026-12-21T07:30:00Z')).slot).toBe('lunch'); // 13:00 IST
    expect(getIstMealSlot(new Date('2026-12-21T11:30:00Z')).slot).toBe('snacks'); // 17:00 IST
    expect(getIstMealSlot(new Date('2026-12-21T15:00:00Z')).slot).toBe('dinner'); // 20:30 IST
    expect(getIstMealSlot(new Date('2026-12-21T18:30:00Z')).slot).toBe('late_night'); // 00:00 IST
  });

  it('returns 3 open, diet- and allergen-safe suggestions (never closed or blocked dishes)', async () => {
    const res = await getTimeOfDaySuggestions({
      db,
      userId: 'sug-user',
      profile: {
        userId: 'sug-user',
        address: 'Indiranagar',
        city: 'Bengaluru',
        lat: 12.9716,
        lng: 77.5946,
        diet: 'jain',
        allergens: ['peanut', 'tree_nuts'],
        defaultBudget: 400,
      },
      now: new Date('2026-12-21T02:30:00Z'), // 08:00 IST breakfast
    });
    expect(res.slot).toBe('breakfast');
    expect(res.suggestions.length).toBe(3);
    // Must NEVER include closed restaurant or Badam Halwa (almond -> tree_nuts) or Bisi Bele Bath (peanut)
    const ids = res.suggestions.map((s) => s.dish_id);
    expect(ids).not.toContain('dish-blr-st-06'); // Badam Halwa
    expect(ids).not.toContain('dish-blr-st-03'); // Bisi Bele Bath
    expect(res.suggestions.every((s) => s.restaurant_id !== 'rest-blr-closed')).toBe(true);
  });

  it('reports what each kind of dish costs from, or why it cannot be ordered, by the ordering rules', async () => {
    const real = await createDb({ pgliteDataDir: 'memory://' });
    try {
      const data = loadDataset('real');
      await seedDatabase(real.db, data);
      const profile = { userId: 'm', address: 'x', city: 'Pune', lat: 18.52, lng: 73.85, diet: 'veg' as const, allergens: ['peanut'], defaultBudget: 400 };
      const { menu } = await getTimeOfDaySuggestions({ db: real.db, userId: 'm', profile });
      expect(menu.length).toBeGreaterThan(5);
      expect(menu.find((m) => /Paneer Biryani/.test(m.dish))).toBeUndefined(); // none in Pune
      for (const m of menu) {
        expect(m.dish).not.toContain('(');
        expect(m.from_inr === null).toBe(m.reason !== null);
        if (/Chicken|Prawn|Fish|Crab|Egg|Mutton|Chikki/.test(m.dish)) expect(m.from_inr, m.dish).toBeNull();
      }
      expect(menu.some((m) => m.from_inr !== null)).toBe(true);
    } finally { await real.close(); }
  });
});
