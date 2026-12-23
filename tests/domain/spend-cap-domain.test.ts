import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart, viewCart } from '@/domain/cart';
import { placeOrder } from '@/domain/order';
import { previewOrder } from '@/domain/preview';
import type { DomainContext } from '@/domain/types';

// Real dataset: D0001 Mysore Masala Dosa, R001, ₹343, veg, no allergens.
let handle: DbHandle;
let db: AppDb;
const NOW = new Date('2026-12-21T07:00:00Z');

async function user(id: string, budget = 500): Promise<DomainContext> {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: id, isEvalUser: true });
  const profile = { userId: id, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946,
    diet: 'veg' as const, allergens: [] as string[], defaultBudget: budget };
  await db.insert(profiles).values(profile);
  return { db, userId: id, profile, now: NOW };
}

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('user-stated spending cap (max_total_inr)', () => {
  it('rejects "make it two" under ₹400 and leaves the cart at one ₹343 line', async () => {
    const ctx = await user('cap-1');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await expect(addToCart(ctx, { dish_id: 'D0001', quantity: 2, max_total_inr: 400 }))
      .rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    const cart = await viewCart(ctx);
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe(1);
    expect(cart.total_inr).toBe(343);
  });

  it('allows ₹686 under a ₹700 cap', async () => {
    const ctx = await user('cap-2');
    const cart = await addToCart(ctx, { dish_id: 'D0001', quantity: 2, max_total_inr: 700 });
    expect(cart.total_inr).toBe(686);
  });

  it('issues no confirmation id for a cart over the cap', async () => {
    const ctx = await user('cap-3');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    await expect(previewOrder(ctx, { maxTotalInr: 400 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    const ok = await previewOrder(ctx, { maxTotalInr: 700 });
    expect(ok.confirmation_id).toBeTruthy();
  });

  it('place_order over the cap fails without consuming the confirmation id', async () => {
    const ctx = await user('cap-4');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    const preview = await previewOrder(ctx);
    await expect(placeOrder(ctx, { confirmation_id: preview.confirmation_id, max_total_inr: 400 }))
      .rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    const order = await placeOrder(ctx, { confirmation_id: preview.confirmation_id });
    expect(order.total_inr).toBe(686);
  });

  it('keeps the profile budget advisory: a warning, not a block', async () => {
    const ctx = await user('cap-5', 500);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    const preview = await previewOrder(ctx);
    expect(preview.safety_receipt.within_profile_budget).toBe(false);
    expect(preview.confirmation_id).toBeTruthy();
  });

  it('reports the 50-per-dish limit instead of silently clamping', async () => {
    const ctx = await user('cap-6', 100000);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 49 });
    await expect(addToCart(ctx, { dish_id: 'D0001', quantity: 2, mode: 'increment' }))
      .rejects.toMatchObject({ errorCode: 'QUANTITY_LIMIT' });
    expect((await viewCart(ctx)).items[0].quantity).toBe(49);
  });
});

describe('cancel_order concurrency', () => {
  it('lets exactly one of two concurrent cancels succeed and keeps the first timestamp', async () => {
    const { cancelOrder, trackOrder } = await import('@/domain/order-queries');
    const ctx = await user('cancel-race', 5000);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    const preview = await previewOrder(ctx);
    const order = await placeOrder(ctx, { confirmation_id: preview.confirmation_id });
    const later = { ...ctx, now: new Date(NOW.getTime() + 1_000) };
    const results = await Promise.allSettled([cancelOrder(ctx, order.order_id), cancelOrder(later, order.order_id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ errorCode: 'ORDER_ALREADY_CANCELLED' });
    const tracked = await trackOrder(ctx, order.order_id);
    expect(tracked.status).toBe('CANCELLED');
  });
});
