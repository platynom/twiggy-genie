// Variants of the release-review regressions. Same in-memory harness as release-review.test.ts.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as dbModule from '@/db/client';
import type { DbHandle } from '@/db/client';
import { dishes, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { loadDataset } from '@/data/adapter';
import { createApiToken } from '@/lib/auth';
import { POST as chat } from '@/app/api/chat/route';
import { POST as mcp } from '@/app/mcp/route';
import { addToCart, viewCart } from '@/domain/cart';
import { applyPlan, leavePlan } from '@/domain/plan-service';
import { currentCartVersion } from '@/domain/cart';
import { POST as propose } from '@/app/api/plan/propose/route';
import { applyGroupToCart, createGroup, getGroupView, groupAction } from '@/domain/groups';
import { previewOrder } from '@/domain/preview';
import { placeOrder } from '@/domain/order';

let h: DbHandle;
beforeAll(async () => {
  h = await dbModule.createDb({ databaseUrl: '', pgliteDataDir: 'memory://' });
  await seedDatabase(h.db, loadDataset('real'));
}, 120000);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { await h?.close(); });

async function fixture(userId: string) {
  const db = h.db;
  await db.insert(users).values({ id: userId, email: userId + '@example.invalid', passwordHash: 'x', name: userId, isEvalUser: true });
  const profile = { userId, address: 'Bengaluru', city: 'Bengaluru', lat: 12.9716, lng: 77.5946,
    diet: 'veg' as const, allergens: [] as string[], defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId, profile, now: new Date('2026-12-21T07:00:00Z') };
}

async function conversation(ctx: Awaited<ReturnType<typeof fixture>>) {
  vi.stubEnv('GENIE_PROVIDER', 'mock');
  vi.stubEnv('FEATURE_PLANNER', '1');
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(ctx.db);
  const { token } = await createApiToken(ctx.db, ctx.userId, 'review');
  const origin = 'http://localhost:39121';
  vi.stubGlobal('fetch', async (url: string | Request, opts?: RequestInit) => {
    const req = new Request(url, opts);
    if (req.url !== origin + '/mcp') throw Error('Only in-process MCP allowed');
    return mcp(req);
  });
  let state = {};
  const history: Array<{role: string; content: string}> = [];
  return async (message: string) => {
    const response = await chat(new NextRequest(origin + '/api/chat', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, state, history }) }));
    const events = (await response.text()).split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5)));
    const done = events.find(e => e.type === 'done');
    expect(done).toBeDefined();
    state = done.state ?? {};
    history.push({role: 'user', content: message}, {role: 'assistant', content: done.reply});
    return events;
  };
}


// Variants of the reviewer's 11 cases (fixes 3, 4, 5, 6, 7). Same harness: in-memory PGlite, real handlers.
const lines = [{dish_id:'D1201',quantity:2},{dish_id:'D1206',quantity:2}]; // R049, ₹830 for 4
const plan = { portions: 4, cap_inr: 1000, extra_diners: [] as Array<{diet:'veg'|'jain'|'eggetarian'|'nonveg';allergens:string[]}> };
type Ctx = Awaited<ReturnType<typeof fixture>>;
const version = async (ctx: Ctx) => currentCartVersion(ctx, await viewCart(ctx));
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { errorCode?: string }) => e.errorCode ?? String(e));
const orderCount = async (ctx: Ctx) => (await ctx.db.execute(`SELECT COUNT(*)::int AS n FROM orders WHERE user_id = '${ctx.userId}'`) as { rows: Array<{n:number}> }).rows[0].n;

// ---- Fix 3: a preview never survives a change to the plan attached to the cart ----
it('ordinary preview, then a plan is attached by another client: the old preview cannot order; a fresh one can', async () => {
  const a = await fixture('v3-two'); const b = { ...a }; // two clients, same account
  await addToCart(a, { dish_id: 'D1201', quantity: 2 }); await addToCart(a, { dish_id: 'D1206', quantity: 2 });
  const old = await previewOrder(a);
  await applyPlan(b, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(b), on_conflict: 'replace' });
  expect(await code(placeOrder(a, { confirmation_id: old.confirmation_id }))).toBe('CART_MODIFIED');
  expect(await orderCount(a)).toBe(0);
  const fresh = await previewOrder(a);
  expect(await code(placeOrder(a, { confirmation_id: fresh.confirmation_id }))).toBe('ok');
  expect(await orderCount(a)).toBe(1);
});

it('plan → preview → leave → identical reapply: the old preview is dead; a fresh preview orders once', async () => {
  const ctx = await fixture('v3-reapply');
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx) });
  const old = await previewOrder(ctx);
  await leavePlan(ctx);
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx), on_conflict: 'replace' });
  expect(await code(placeOrder(ctx, { confirmation_id: old.confirmation_id }))).toBe('CART_MODIFIED');
  const fresh = await previewOrder(ctx);
  expect(await code(placeOrder(ctx, { confirmation_id: fresh.confirmation_id }))).toBe('ok');
  expect(await orderCount(ctx)).toBe(1);
});

it('plan → ordinary (leave) → plan again: every transition retires the outstanding preview', async () => {
  const ctx = await fixture('v3-cycle');
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx) });
  const p1 = await previewOrder(ctx);
  await leavePlan(ctx);
  expect(await code(placeOrder(ctx, { confirmation_id: p1.confirmation_id }))).toBe('CART_MODIFIED');
  const p2 = await previewOrder(ctx); // ordinary cart now
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx), on_conflict: 'replace' });
  expect(await code(placeOrder(ctx, { confirmation_id: p2.confirmation_id }))).toBe('CART_MODIFIED');
  expect(await orderCount(ctx)).toBe(0);
});

it('attaching a plan with identical lines changes the cart version (conditional reads see it)', async () => {
  const ctx = await fixture('v3-etag');
  await addToCart(ctx, { dish_id: 'D1201', quantity: 2 }); await addToCart(ctx, { dish_id: 'D1206', quantity: 2 });
  const before = await version(ctx);
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: before, on_conflict: 'replace' });
  const after = await version(ctx);
  expect(after).not.toBe(before);
  expect((await viewCart(ctx)).total_inr).toBe(830);
  await leavePlan(ctx);
  expect(await version(ctx)).not.toBe(after);
});

it('a failed apply rolls back and does not retire a valid preview', async () => {
  const ctx = await fixture('v3-rollback');
  await addToCart(ctx, { dish_id: 'D1201', quantity: 1 });
  const p = await previewOrder(ctx);
  expect(await code(applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: 'stale', on_conflict: 'replace' }))).not.toBe('ok');
  expect(await code(placeOrder(ctx, { confirmation_id: p.confirmation_id }))).toBe('ok');
});

// ---- Fix 4: approvals are bound to the reviewed economics ----
it('group: a price change after approval reopens it, keeps the existing cart and returns the diff; re-approval imports the new price', async () => {
  const ctx = await fixture('v4-group');
  await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
  const keep = await viewCart(ctx);
  const {id} = await createGroup(ctx, {planned_portions:4,cap_inr:1000,restaurant_id:'R049',seed_lines:lines});
  const g = await getGroupView(ctx,id);
  await groupAction(ctx,id,g.revision,{action:'freeze'});
  await ctx.db.update(dishes).set({priceInr:250}).where(eq(dishes.id,'D1206'));
  try {
    const err = await applyGroupToCart(ctx,id,{expected_revision:g.revision,expected_cart_version:await version(ctx),on_conflict:'replace'})
      .then(() => null, (e) => e as { errorCode: string; message: string; diff: { old_total_inr: number; new_total_inr: number; price_changes: Array<{dish_id:string;old_unit_price_inr:number;new_unit_price_inr:number}> } });
    expect(err?.errorCode).toBe('GROUP_REVIEW_REQUIRED');
    expect(err?.diff).toMatchObject({ old_total_inr: 830, new_total_inr: 868, price_changes: [{ dish_id: 'D1206', old_unit_price_inr: 231, new_unit_price_inr: 250 }] });
    expect(err?.message).toContain('₹868');
    expect((await viewCart(ctx)).items).toEqual(keep.items); // old cart preserved
    const reopened = await getGroupView(ctx,id);
    expect(reopened.status).toBe('open');
    expect(reopened.revision).toBe(g.revision + 1);
    await groupAction(ctx,id,reopened.revision,{action:'freeze'});
    const r = await applyGroupToCart(ctx,id,{expected_revision:reopened.revision,expected_cart_version:await version(ctx),on_conflict:'replace'});
    expect(r.cart.total_inr).toBe(868);
  } finally {
    await ctx.db.update(dishes).set({priceInr:231}).where(eq(dishes.id,'D1206'));
  }
});

it('single plan: applying after a price change needs a new review when the reviewed total is sent', async () => {
  const ctx = await fixture('v4-plan');
  await ctx.db.update(dishes).set({priceInr:250}).where(eq(dishes.id,'D1206'));
  try {
    expect(await code(applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx), expected_total_inr: 830 }))).toBe('PLAN_CHANGED');
    expect((await viewCart(ctx)).total_inr).toBe(0);
    expect((await applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await version(ctx), expected_total_inr: 868 })).cart.total_inr).toBe(868);
  } finally {
    await ctx.db.update(dishes).set({priceInr:231}).where(eq(dishes.id,'D1206'));
  }
});

// ---- Fix 5: a deadline never clears or replaces an active cap ----
it('an active cap survives a later deadline message in chat', async () => {
  const ctx = await fixture('v5-cap');
  const turn = await conversation(ctx);
  const s1 = (await turn('keep it under ₹600')).find(e => e.type === 'done').state;
  expect(s1.spendCapInr).toBe(600);
  const s2 = (await turn('and deliver within 120 minutes')).find(e => e.type === 'done').state;
  expect(s2.spendCapInr).toBe(600);
});

// ---- Fix 6: truthful headcounts ----
it.each([[1, true], [20, true], [21, false], [50, false]])('chat: %i people → plan only within 1–20, never silently changed', async (n, plans) => {
  const ctx = await fixture('v6-chat-' + n);
  const turn = await conversation(ctx);
  const events = await turn(`Feed ${n} people under ₹20000`);
  const proposal = events.find(e => e.type === 'plan_proposed')?.proposal;
  if (plans) expect(proposal?.request.portions).toBe(n);
  else {
    expect(proposal).toBeUndefined();
    expect(events.some(e => e.type === 'text_delta' && e.text.includes(String(n)) && /20/.test(e.text))).toBe(true);
  }
  expect((await viewCart(ctx)).total_inr).toBe(0);
});

it.each([0, 21, 50])('form: %i portions is rejected by the server', async (n) => {
  const ctx = await fixture('v6-form-' + n);
  vi.stubEnv('FEATURE_PLANNER', '1');
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(ctx.db);
  const { token } = await createApiToken(ctx.db, ctx.userId, 'form');
  const res = await propose(new NextRequest('http://localhost/api/plan/propose', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...plan, portions: n }) }));
  expect(res.status).toBe(400);
});

it('group: requested portions different from the plan need an explicit decision before approval', async () => {
  const ctx = await fixture('v6-group');
  const {id} = await createGroup(ctx, {planned_portions:4,cap_inr:1000,restaurant_id:'R049',seed_lines:[{dish_id:'D1201',quantity:3}]});
  const g = await getGroupView(ctx,id);
  expect(g.portion_mismatch).toEqual({ planned: 4, requested: 3 });
  expect(await code(groupAction(ctx,id,g.revision,{action:'freeze'}))).toBe('PORTION_DECISION_REQUIRED');
  expect((await getGroupView(ctx,id)).status).toBe('open');
  await groupAction(ctx,id,g.revision,{action:'freeze',accept_portion_difference:true});
  expect((await getGroupView(ctx,id)).status).toBe('frozen');
});

// ---- Fix 7: cuisine / spice / arrival limits stay attached ----
it('a plan with a spice limit blocks a later spicier add, atomically', async () => {
  const ctx = await fixture('v7-add');
  await applyPlan(ctx, { restaurant_id: 'R049', lines, plan: { ...plan, max_spice: 1 }, expected_cart_version: await version(ctx) });
  const [hot] = await ctx.db.execute(`SELECT id FROM dishes WHERE restaurant_id = 'R049' AND spice_level > 1 AND is_available AND (is_veg OR veg_type = 'veg') AND allergens IS NOT NULL LIMIT 1`).then((r) => (r as { rows: Array<{id:string}> }).rows);
  expect(hot, 'catalog has a spicier veg dish at R049').toBeDefined();
  expect(await code(addToCart(ctx, { dish_id: hot.id, quantity: 1 }))).toBe('PLAN_PREFERENCE_VIOLATION');
  expect((await viewCart(ctx)).total_inr).toBe(830);
});

it('a group carries the spice limit: a seeded dish above it is a visible conflict and blocks approval', async () => {
  const ctx = await fixture('v7-group');
  const {id} = await createGroup(ctx, {planned_portions:4,cap_inr:1000,restaurant_id:'R049',max_spice:0,seed_lines:lines});
  const g = await getGroupView(ctx,id);
  expect(g.preferences.max_spice).toBe(0);
  expect(g.conflicts.join(' ')).toMatch(/spice level 1/);
  expect(await code(groupAction(ctx,id,g.revision,{action:'freeze'}))).toBe('GROUP_NOT_READY');
});
