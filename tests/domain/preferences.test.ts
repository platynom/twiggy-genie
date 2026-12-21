import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart } from '@/domain/cart';
import { placeOrder } from '@/domain/order';
import { getUsualOrderSuggestion } from '@/domain/preferences';
import { previewOrder } from '@/domain/preview';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const BASE_NOW = new Date('2026-12-21T07:00:00Z');

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('synthetic'));
});

afterAll(async () => {
  await handle.close();
});

async function makeUser(id: string, allergens: string[] = []): Promise<DomainContext> {
  await db.insert(users).values({
    id,
    email: `${id}@pref.local`,
    passwordHash: 'x',
    name: id,
    isEvalUser: true,
  });
  await db.insert(profiles).values({
    userId: id,
    address: 'Indiranagar',
    city: 'Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    diet: 'veg',
    allergens,
    defaultBudget: 1000,
  });
  return {
    db,
    userId: id,
    profile: {
      userId: id,
      address: 'Indiranagar',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      diet: 'veg',
      allergens,
      defaultBudget: 1000,
    },
    now: BASE_NOW,
  };
}

describe('G2 usual-order preference memory', () => {
  it('returns null when user has no history and stays strictly isolated per user', async () => {
    const u1 = await makeUser('pref-u1');
    const u2 = await makeUser('pref-u2');
    expect(await getUsualOrderSuggestion(u1)).toBeNull();

    // u1 orders Dal Makhani (contains dairy)
    await addToCart(u1, { dish_id: 'dish-blr-sp-01', quantity: 2 });
    const prev = await previewOrder(u1);
    await placeOrder(u1, { confirmation_id: prev.confirmation_id });

    // u2 still has NO suggestion
    expect(await getUsualOrderSuggestion(u2)).toBeNull();

    // u1 gets Spice Route Kitchen suggestion
    const usual = await getUsualOrderSuggestion(u1);
    expect(usual?.restaurant_id).toBe('rest-blr-spice');
    expect(usual?.items[0].dish_id).toBe('dish-blr-sp-01');
    expect(usual?.items[0].quantity).toBe(2);

    // If u1 later adds dairy allergy, usual EXCLUDES Dal Makhani safely!
    const u1DairyAllergic: DomainContext = {
      ...u1,
      profile: { ...u1.profile, allergens: ['dairy'] },
    };
    const filtered = await getUsualOrderSuggestion(u1DairyAllergic);
    expect(filtered).toBeNull();
  });
});
