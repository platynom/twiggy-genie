/**
 * Stored order spending limit (B01-B30): one server-side limit binds Genie, the web cart buttons,
 * REST and MCP; it survives refreshes and new tabs; the strictest of order limit / plan cap /
 * group cap / per-call cap applies; recovery (reduce, remove, clear) is always possible.
 * Real dataset, R001: D0001 Mysore Masala Dosa ₹343 · D0005 Idli Sambar ₹286 · D0003 Rava Upma ₹343 (gluten, tree_nut).
 */
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { eq } from 'drizzle-orm';
import { loadDataset } from '@/data/adapter';
import { createDb, getDb, type AppDb, type DbHandle } from '@/db/client';
import { orders, profiles, spendLimits, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart, clearCart, currentCartVersion, viewCart } from '@/domain/cart';
import { setCartConstraints } from '@/domain/cart-constraints';
import { placeOrder } from '@/domain/order';
import { previewOrder } from '@/domain/preview';
import {
  applyStatedSpendLimit, bindingLimit, collectHardLimits, loadHardLimits, loadSpendLimit, summarizeBudget,
} from '@/domain/spend-limit';
import type { DomainContext } from '@/domain/types';
import { createMcpServer } from '@/mcp/server';
import { POST as itemsRoute } from '@/app/api/cart/items/route';
import { GET as cartRoute, DELETE as clearRoute } from '@/app/api/cart/route';
import { DELETE as limitRoute } from '@/app/api/cart/limit/route';
import { POST as mint } from '@/app/api/eval/token/route';
import { getAuthFromBearer } from '@/lib/auth';

vi.mock('@/db/client', { spy: true });
let handle: DbHandle;
let db: AppDb;
const NOW = new Date('2026-12-21T07:00:00Z');

async function user(id: string, opts: { budget?: number; allergens?: string[] } = {}): Promise<DomainContext> {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: id, isEvalUser: true });
  const profile = { userId: id, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946,
    diet: 'veg' as const, allergens: opts.allergens ?? [], defaultBudget: opts.budget ?? 500 };
  await db.insert(profiles).values(profile);
  return { db, userId: id, profile, now: NOW };
}
const limitOf = async (ctx: DomainContext) => (await loadSpendLimit(db, ctx.userId))?.maxTotalInr ?? null;

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  vi.mocked(getDb).mockResolvedValue(db);
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('one stored limit binds every client', () => {
  it('B01/B10 a limit stated with a rejected "make it two" is stored, and the chat-path edit (max_total_inr injected) is rejected', async () => {
    const ctx = await user('b01');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    expect(await applyStatedSpendLimit(ctx, 'make it two but keep the entire order under ₹400')).toBe('set');
    await expect(addToCart(ctx, { dish_id: 'D0001', quantity: 2, mode: 'set', max_total_inr: 400 }))
      .rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED', message: expect.stringContaining('₹686') });
    expect(await limitOf(ctx)).toBe(400); // B10: the rejection does not drop the limit
  });

  it('B02/B03/B08/B09 the cart plus button (REST set-quantity, no cap in the body) is rejected and nothing changes', async () => {
    const { token } = await (await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }))).json();
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const a = (await getAuthFromBearer(db, token))!;
    const ctx = { db, userId: a.user.id, profile: a.profile, now: NOW };
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await setCartConstraints(ctx, { source: 'plan', portions: 1, capInr: 1600, diners: [{ diet: 'veg', allergens: [] }] });
    await applyStatedSpendLimit(ctx, 'keep it under ₹400');
    const versionBefore = await currentCartVersion(ctx, await viewCart(ctx));
    for (const body of [{ dish_id: 'D0001', quantity: 2, mode: 'set' }, { dish_id: 'D0001', quantity: 1, mode: 'increment' }, { dish_id: 'D0005', quantity: 1 }]) {
      const res = await itemsRoute(new NextRequest('http://localhost/api/cart/items', { method: 'POST', headers: h, body: JSON.stringify(body) }));
      expect(res.status).toBe(422);
      const j = await res.json();
      expect(j).toMatchObject({ error_code: 'BUDGET_EXCEEDED' });
      expect(j.message).toMatch(/exceeds the order limit of ₹400\. Your cart hasn't been changed\./);
    }
    const cart = await viewCart(ctx);
    expect(cart.items.map((i) => [i.dish_id, i.quantity])).toEqual([['D0001', 1]]);
    expect(cart.total_inr).toBe(343);
    expect(await currentCartVersion(ctx, cart)).toBe(versionBefore); // constraints and limit untouched (B09)
    expect((await loadHardLimits(ctx)).map((l) => [l.source, l.limit_inr])).toEqual([['order_limit', 400], ['meal_plan', 1600]]);
  });

  it('B04 an MCP client that never passes max_total_inr is still bound by the stored limit', async () => {
    const ctx = await user('b04');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await applyStatedSpendLimit(ctx, 'under ₹400 please');
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const [u] = await db.select().from(users).where(eq(users.id, 'b04'));
    const server = createMcpServer({ user: u, profile: ctx.profile } as never, db);
    await server.connect(st);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(ct);
    const add = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 2 } });
    expect(add.isError).toBe(true);
    expect(JSON.stringify(add.content)).toContain('BUDGET_EXCEEDED');
    const view = await client.callTool({ name: 'view_cart', arguments: {} });
    expect(JSON.parse((view.content as Array<{ text: string }>)[0].text).total_inr).toBe(343);
    await client.close();
  });

  it('B05/B06/B07 the limit lives on the server: a fresh GET (refresh, another page, a new tab) reports it', async () => {
    const { token } = await (await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }))).json();
    const a = (await getAuthFromBearer(db, token))!;
    const ctx = { db, userId: a.user.id, profile: a.profile, now: NOW };
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await applyStatedSpendLimit(ctx, 'keep the order under ₹400');
    for (let i = 0; i < 2; i++) {
      const body = await (await cartRoute(new NextRequest('http://localhost/api/cart', { headers: { Authorization: `Bearer ${token}` } }))).json();
      expect(body.budget).toMatchObject({ kind: 'hard', source: 'order_limit', limit_inr: 400, remaining_inr: 57, blocked: false });
    }
  });
});

describe('limit semantics', () => {
  it('B11/B12/B13 within succeeds, equal succeeds (inclusive), above is rejected', async () => {
    const ctx = await user('b11');
    await applyStatedSpendLimit(ctx, 'within ₹686');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    expect((await addToCart(ctx, { dish_id: 'D0001', quantity: 2 })).total_inr).toBe(686); // equal to the limit
    await expect(addToCart(ctx, { dish_id: 'D0005', quantity: 1 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    expect((await previewOrder(ctx)).total_inr).toBe(686);
  });

  it('B14/B15/B16/B20 a limit lowered below the cart blocks preview but allows reducing, removing and clearing', async () => {
    const ctx = await user('b14');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    await addToCart(ctx, { dish_id: 'D0005', quantity: 1 }); // ₹972
    await applyStatedSpendLimit(ctx, 'keep it under ₹700');
    expect((await viewCart(ctx)).items).toHaveLength(2); // never silently discarded
    await expect(previewOrder(ctx)).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    expect((await addToCart(ctx, { dish_id: 'D0005', quantity: 0 })).total_inr).toBe(686); // remove
    await addToCart(ctx, { dish_id: 'D0005', quantity: 1 }).catch(() => undefined);
    expect((await viewCart(ctx)).total_inr).toBe(686);
    await applyStatedSpendLimit(ctx, 'keep it under ₹400');
    expect((await addToCart(ctx, { dish_id: 'D0001', quantity: 1, mode: 'set', max_total_inr: 400 })).total_inr).toBe(343); // reduce, even via Genie's capped call
    expect((await previewOrder(ctx)).total_inr).toBe(343);
    await clearCart(ctx);
    expect((await viewCart(ctx)).items).toEqual([]);
    expect(await limitOf(ctx)).toBe(400); // clearing the cart is not removing the limit
  });

  it('B17/B18 the user can raise or remove the limit explicitly; a failed increase never raises it', async () => {
    const ctx = await user('b17');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await applyStatedSpendLimit(ctx, 'under ₹400');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 }).catch(() => undefined);
    expect(await limitOf(ctx)).toBe(400);
    expect(await applyStatedSpendLimit(ctx, 'ok raise it, keep it under ₹800')).toBe('set');
    expect((await addToCart(ctx, { dish_id: 'D0001', quantity: 2 })).total_inr).toBe(686);
    expect(await applyStatedSpendLimit(ctx, 'remove the limit')).toBe('cleared');
    expect(await limitOf(ctx)).toBeNull();
    expect((await addToCart(ctx, { dish_id: 'D0005', quantity: 1 })).total_inr).toBe(972);
    expect(await applyStatedSpendLimit(ctx, 'add one idli')).toBe('none');
  });

  it('B19/B24 the strictest hard limit binds; removing the order limit leaves the meal-plan cap in force', async () => {
    const ctx = await user('b19');
    await setCartConstraints(ctx, { source: 'plan', portions: 4, capInr: 1600, diners: [{ diet: 'veg', allergens: [] }] });
    await applyStatedSpendLimit(ctx, 'keep it under ₹1,400');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 4 }); // ₹1,372
    await expect(addToCart(ctx, { dish_id: 'D0005', quantity: 1 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED', message: expect.stringContaining('order limit of ₹1,400') });
    expect(bindingLimit(await loadHardLimits(ctx))).toMatchObject({ source: 'order_limit', limit_inr: 1400 });
    await applyStatedSpendLimit(ctx, 'no budget');
    expect(bindingLimit(await loadHardLimits(ctx))).toMatchObject({ source: 'meal_plan', limit_inr: 1600 });
    // ₹1,372 + ₹286 = ₹1,658: allowed by no order limit, still over the ₹1,600 plan cap.
    await expect(addToCart(ctx, { dish_id: 'D0005', quantity: 1 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    expect((await viewCart(ctx)).total_inr).toBe(1372);
  });

  it('B23 the profile default budget is a guide, never a block', async () => {
    const ctx = await user('b23', { budget: 300 });
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    const p = await previewOrder(ctx);
    expect(p.total_inr).toBe(686);
    expect((await placeOrder(ctx, { confirmation_id: p.confirmation_id })).status).toBe('PLACED');
  });

  it('B25 one user\'s limit never touches another user', async () => {
    const a = await user('b25a');
    const b = await user('b25b');
    await applyStatedSpendLimit(a, 'under ₹400');
    expect((await addToCart(b, { dish_id: 'D0001', quantity: 2 })).total_inr).toBe(686);
    expect(await limitOf(b)).toBeNull();
  });

  it('B28 allergen and diet guards still apply whatever the limit', async () => {
    const ctx = await user('b28', { allergens: ['gluten'] });
    await applyStatedSpendLimit(ctx, 'under ₹5000');
    await expect(addToCart(ctx, { dish_id: 'D0003', quantity: 1 })).rejects.toMatchObject({ errorCode: 'ALLERGEN_VIOLATION' });
    await applyStatedSpendLimit(ctx, 'remove the limit');
    await expect(addToCart(ctx, { dish_id: 'D0003', quantity: 1 })).rejects.toMatchObject({ errorCode: 'ALLERGEN_VIOLATION' });
  });

  it('B27 concurrent increments cannot together exceed the limit', async () => {
    const ctx = await user('b27');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await applyStatedSpendLimit(ctx, 'under ₹700');
    const results = await Promise.allSettled([1, 2, 3].map(() => addToCart(ctx, { dish_id: 'D0001', quantity: 1, mode: 'increment' })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await viewCart(ctx)).total_inr).toBe(686);
  });
});

describe('checkout integrity', () => {
  it('B21 a preview made before the limit changed cannot be confirmed', async () => {
    const ctx = await user('b21');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    const p1 = await previewOrder(ctx);
    await applyStatedSpendLimit(ctx, 'under ₹400'); // lowered below the preview: refused as over the limit
    await expect(placeOrder(ctx, { confirmation_id: p1.confirmation_id })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    await applyStatedSpendLimit(ctx, 'under ₹1000'); // raised: the old approval was retired by the change
    const p2 = await previewOrder(ctx);
    await applyStatedSpendLimit(ctx, 'under ₹900');
    await expect(placeOrder(ctx, { confirmation_id: p2.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    await applyStatedSpendLimit(ctx, 'under ₹900'); // re-stating the same amount retires nothing
    const p3 = await previewOrder(ctx);
    await applyStatedSpendLimit(ctx, 'yes keep it under ₹900');
    expect((await placeOrder(ctx, { confirmation_id: p3.confirmation_id })).status).toBe('PLACED');
  });

  it('B22 placement revalidates against the limit as it is now', async () => {
    const ctx = await user('b22');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 2 });
    const p = await previewOrder(ctx);
    // Written directly (no preview retirement) to prove place_order itself re-checks the limit.
    await db.insert(spendLimits).values({ userId: ctx.userId, maxTotalInr: 400 });
    await expect(placeOrder(ctx, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    expect(await db.select().from(orders).where(eq(orders.userId, ctx.userId))).toHaveLength(0);
  });

  it('B26 a completed order removes its limit; the next unrelated cart starts without it', async () => {
    const ctx = await user('b26');
    await applyStatedSpendLimit(ctx, 'under ₹400');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    const p = await previewOrder(ctx);
    await placeOrder(ctx, { confirmation_id: p.confirmation_id });
    expect(await limitOf(ctx)).toBeNull();
    expect((await addToCart(ctx, { dish_id: 'D0001', quantity: 2 })).total_inr).toBe(686);
  });

  it('B29/B30 high-value double confirmation and single placement are intact', async () => {
    const ctx = await user('b29');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 6 }); // ₹2,058
    const p = await previewOrder(ctx);
    expect(p.safety_receipt.requires_high_value_ack).toBe(true);
    await expect(placeOrder(ctx, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'HIGH_VALUE_ACK_REQUIRED' });
    const placed = await placeOrder(ctx, { confirmation_id: p.confirmation_id, high_value_ack: true });
    expect(placed.status).toBe('PLACED');
    await expect(placeOrder(ctx, { confirmation_id: p.confirmation_id, high_value_ack: true })).rejects.toMatchObject({ errorCode: 'CONFIRMATION_ALREADY_USED' });
    expect(await db.select().from(orders).where(eq(orders.userId, ctx.userId))).toHaveLength(1);
  });
});

describe('routes', () => {
  it('DELETE /api/cart/limit removes only the order limit; DELETE /api/cart keeps it', async () => {
    const { token } = await (await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }))).json();
    const a = (await getAuthFromBearer(db, token))!;
    const ctx = { db, userId: a.user.id, profile: a.profile, now: NOW };
    const h = { Authorization: `Bearer ${token}` };
    await setCartConstraints(ctx, { source: 'plan', portions: 2, capInr: 900, diners: [{ diet: 'veg', allergens: [] }] });
    await applyStatedSpendLimit(ctx, 'under ₹500');
    await clearRoute(new NextRequest('http://localhost/api/cart', { method: 'DELETE', headers: h }));
    expect(await limitOf(ctx)).toBe(500);
    expect(await (await limitRoute(new NextRequest('http://localhost/api/cart/limit', { method: 'DELETE', headers: h }))).json()).toEqual({ removed: true });
    expect((await loadHardLimits(ctx)).map((l) => l.source)).toEqual(['meal_plan']);
    expect((await limitRoute(new NextRequest('http://localhost/api/cart/limit', { method: 'DELETE' }))).status).toBe(401);
  });
});

describe('budget summary (M01-M07, M10, M11)', () => {
  const hard = (order: number | null, plan: number | null) => collectHardLimits(
    order === null ? null : { userId: 'x', maxTotalInr: order, createdAt: NOW, updatedAt: NOW },
    plan === null ? null : { userId: 'x', source: 'plan', groupId: null, portions: 4, capInr: plan, diners: [], cuisine: null, maxSpice: null, maxEtaMinutes: null, revision: 1, createdAt: NOW, updatedAt: NOW },
  );
  it('M01 default budget only', () => {
    expect(summarizeBudget(343, [], 500)).toMatchObject({ kind: 'guide', label: 'Default budget', limit_inr: 500, remaining_inr: 157, over_inr: 0, blocked: false });
  });
  it('M02 over the guide is advisory, not blocked', () => {
    expect(summarizeBudget(686, [], 500)).toMatchObject({ kind: 'guide', over_inr: 186, remaining_inr: 0, blocked: false, percent: 100 });
  });
  it('M03 an order limit replaces the guide', () => {
    expect(summarizeBudget(343, hard(400, null), 500)).toMatchObject({ kind: 'hard', label: 'Order limit', limit_inr: 400, remaining_inr: 57 });
  });
  it('M04/M05 a meal-plan cap replaces the guide: ₹1,226 of ₹1,600 leaves ₹374', () => {
    expect(summarizeBudget(1226, hard(null, 1600), 500)).toMatchObject({ kind: 'hard', label: 'Meal-plan budget', limit_inr: 1600, remaining_inr: 374, over_inr: 0, blocked: false });
  });
  it('M06 several hard limits: the strictest binds and the others are listed', () => {
    const s = summarizeBudget(1226, hard(1400, 1600), 500);
    expect(s).toMatchObject({ source: 'order_limit', limit_inr: 1400, remaining_inr: 174 });
    expect(s.hard_limits.map((l) => l.limit_inr)).toEqual([1400, 1600]);
  });
  it('M07 removing the order limit falls back to the plan cap', () => {
    expect(summarizeBudget(1226, hard(null, 1600), 500).limit_inr).toBe(1600);
  });
  it('M10 exactly at a limit is within it', () => {
    expect(summarizeBudget(400, hard(400, null), 500)).toMatchObject({ remaining_inr: 0, over_inr: 0, blocked: false, percent: 100 });
  });
  it('M11 no budget data gives no numbers to render, never NaN', () => {
    const s = summarizeBudget(Number.NaN, [], null);
    expect(s).toMatchObject({ kind: 'none', limit_inr: null, total_inr: 0, percent: 0 });
    expect(JSON.stringify(summarizeBudget(0, [], 0))).not.toMatch(/NaN|Infinity|null,"remaining_inr":-/);
    expect(summarizeBudget(0, hard(400, null), 500)).toMatchObject({ percent: 0, remaining_inr: 400 });
  });
  it('over a hard limit is blocked', () => {
    expect(summarizeBudget(686, hard(400, null), 500)).toMatchObject({ blocked: true, over_inr: 286 });
  });
});
