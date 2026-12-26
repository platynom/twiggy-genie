import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { cartConstraints, orders, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart, cartVersion, viewCart } from '@/domain/cart';
import { loadCartConstraints, setCartConstraints } from '@/domain/cart-constraints';
import { placeOrder } from '@/domain/order';
import { applyPlan, leavePlan, proposePlan, type PlanInput } from '@/domain/plan-service';
import { previewOrder } from '@/domain/preview';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const NOW = new Date('2026-12-21T07:00:00Z');
const FIXTURE = { restaurant_id: 'R049', lines: [{ dish_id: 'D1201', quantity: 2 }, { dish_id: 'D1206', quantity: 2 }] };
const PLAN: PlanInput = { portions: 4, cap_inr: 1000, extra_diners: [{ diet: 'jain', allergens: [] }, { diet: 'veg', allergens: ['peanut'] }] };

async function user(id: string, allergens: string[] = []): Promise<DomainContext> {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: id, isEvalUser: true });
  const profile = { userId: id, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' as const, allergens, defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId: id, profile, now: NOW };
}
const orderCount = async (uid: string) => (await db.select({ n: count() }).from(orders).where(eq(orders.userId, uid)))[0].n;

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('plan service', () => {
  it('proposes read-only: the cart and orders are untouched', async () => {
    const ctx = await user('ps-1');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    const before = await viewCart(ctx);
    const res = await proposePlan(ctx, PLAN);
    expect(res.result.ok).toBe(true);
    expect(res.diner_count_with_rules).toBe(3);
    expect(await viewCart(ctx)).toEqual(before);
    expect(res.cart_version).toBe(cartVersion(before));
    expect(await loadCartConstraints(db, ctx.userId)).toBeNull();
  });

  it('applies the fixture atomically into an empty cart, attaches the plan, creates no order', async () => {
    const ctx = await user('ps-2');
    const empty = await viewCart(ctx);
    const out = await applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: cartVersion(empty) });
    expect(out.cart.total_inr).toBe(830);
    expect(out.cart.items.map((i) => [i.dish_id, i.quantity])).toEqual([['D1201', 2], ['D1206', 2]]);
    expect(out.attached_plan).toMatchObject({ source: 'plan', portions: 4, cap_inr: 1000, diner_rule_sets: 3 });
    expect(await orderCount(ctx.userId)).toBe(0);
  });

  it('refuses a stale review, asks before replacing a non-empty cart, and keeps it on refusal', async () => {
    const ctx = await user('ps-3');
    const v0 = cartVersion(await viewCart(ctx));
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await expect(applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: v0 })).rejects.toMatchObject({ errorCode: 'CART_CHANGED' });
    const v1 = cartVersion(await viewCart(ctx));
    await expect(applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: v1 })).rejects.toMatchObject({ errorCode: 'CART_CONFLICT' });
    await expect(applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: v1, on_conflict: 'keep' })).rejects.toMatchObject({ errorCode: 'DIFFERENT_RESTAURANT_IN_CART' });
    expect((await viewCart(ctx)).items.map((i) => i.dish_id)).toEqual(['D0001']);
    expect(await loadCartConstraints(db, ctx.userId)).toBeNull();
    const replaced = await applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: v1, on_conflict: 'replace' });
    expect(replaced.removed).toEqual([{ dish_id: 'D0001', name: 'Mysore Masala Dosa', quantity: 1 }]);
    expect(replaced.cart.total_inr).toBe(830);
  });

  it('re-validates on the server: a dairy profile change after review rejects the paneer and rolls back', async () => {
    const ctx = await user('ps-4');
    const v = cartVersion(await viewCart(ctx));
    const stricter = { ...ctx, profile: { ...ctx.profile, allergens: ['dairy'] } };
    await db.update(profiles).set({ allergens: ['dairy'] }).where(eq(profiles.userId, ctx.userId));
    await expect(applyPlan(stricter, { plan: PLAN, ...FIXTURE, expected_cart_version: v }))
      .rejects.toMatchObject({ errorCode: 'PLAN_INVALID', details: { problems: ['Paneer Butter Masala does not suit every diner.'] } });
    expect((await viewCart(ctx)).items).toEqual([]);
    expect(await loadCartConstraints(db, ctx.userId)).toBeNull();
  });

  it('rejects a tampered total or lines (UI totals are display only)', async () => {
    const ctx = await user('ps-5');
    const v = cartVersion(await viewCart(ctx));
    await expect(applyPlan(ctx, { plan: { ...PLAN, cap_inr: 800 }, ...FIXTURE, expected_cart_version: v })).rejects.toMatchObject({ errorCode: 'PLAN_INVALID' });
    await expect(applyPlan(ctx, { plan: PLAN, restaurant_id: 'R049', lines: [{ dish_id: 'D0001', quantity: 4 }], expected_cart_version: v })).rejects.toMatchObject({ errorCode: 'PLAN_INVALID' });
    expect((await viewCart(ctx)).items).toEqual([]);
  });

  it('keeps the plan restrictions across ordinary MCP-style edits, preview and checkout', async () => {
    const ctx = await user('ps-6');
    await applyPlan(ctx, { plan: PLAN, ...FIXTURE, expected_cart_version: cartVersion(await viewCart(ctx)) });
    // Over the plan cap: rolled back.
    await expect(addToCart(ctx, { dish_id: 'D1206', quantity: 3 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    // A dish one diner cannot have (not Jain-friendly) is blocked even though the owner may eat it.
    const r049 = await (await import('@/domain/menu')).getMenu(ctx, 'R049');
    const notJain = r049.dishes.find((d) => d.allowed_for_you && !d.is_jain)!;
    await expect(addToCart(ctx, { dish_id: notJain.id, quantity: 1, mode: 'increment' })).rejects.toMatchObject({ errorCode: 'DIET_VIOLATION' });
    expect((await viewCart(ctx)).total_inr).toBe(830);
    // Removal always works and the plan stays attached.
    await addToCart(ctx, { dish_id: 'D1206', quantity: 1 });
    expect(await loadCartConstraints(db, ctx.userId)).not.toBeNull();

    // Preview is bound to the plan; changing or leaving the plan invalidates it.
    const p1 = await previewOrder(ctx);
    await leavePlan(ctx);
    await expect(placeOrder(ctx, { confirmation_id: p1.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    expect(await orderCount(ctx.userId)).toBe(0);

    // Re-attach, preview, order: the plan is fulfilled and removed by the order.
    await setCartConstraints(ctx, { source: 'plan', portions: 3, capInr: 1000, diners: [{ diet: 'jain', allergens: [] }] });
    const p2 = await previewOrder(ctx);
    await placeOrder(ctx, { confirmation_id: p2.confirmation_id });
    expect(await orderCount(ctx.userId)).toBe(1);
    expect(await loadCartConstraints(db, ctx.userId)).toBeNull();
  });

  it('a preview made before a plan was attached cannot be used after', async () => {
    const ctx = await user('ps-7');
    await addToCart(ctx, { dish_id: 'D1201', quantity: 1 });
    const p = await previewOrder(ctx);
    await setCartConstraints(ctx, { source: 'plan', portions: 1, capInr: 500, diners: [{ diet: 'veg', allergens: [] }] });
    await expect(placeOrder(ctx, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
  });

  it('cascades on user deletion and leaves other accounts alone', async () => {
    const a = await user('ps-8');
    const b = await user('ps-9');
    await applyPlan(a, { plan: PLAN, ...FIXTURE, expected_cart_version: cartVersion(await viewCart(a)) });
    expect(await loadCartConstraints(db, b.userId)).toBeNull();
    await db.delete(users).where(eq(users.id, a.userId));
    expect(await db.select().from(cartConstraints).where(eq(cartConstraints.userId, a.userId))).toEqual([]);
  });
});
