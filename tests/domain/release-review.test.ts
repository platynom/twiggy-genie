// Copy into tests/domain/release-review.test.ts. Run with Vitest from the candidate root.
// All writes are to in-memory PGlite. MCP requests route directly to the real local handler.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { parseSpendCap } from '@/agent/spend-cap';
import { eq } from 'drizzle-orm';
import * as dbModule from '@/db/client';
import type { DbHandle } from '@/db/client';
import { dishes, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { loadDataset } from '@/data/adapter';
import { createApiToken } from '@/lib/auth';
import { POST as chat } from '@/app/api/chat/route';
import { POST as mcp } from '@/app/mcp/route';
import { addToCart, cartVersion, viewCart } from '@/domain/cart';
import { applyPlan, leavePlan } from '@/domain/plan-service';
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

it('a new planning conversation retires the earlier personal preview', async () => {
  const ctx = await fixture('turn');
  const turn = await conversation(ctx);
  await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
  expect((await turn('preview order')).some(e => e.type === 'preview_shown')).toBe(true);
  expect((await turn('Feed four people under ₹1000, one Jain, peanut allergy')).some(e => e.type === 'plan_proposed')).toBe(true);
  const reply = await turn('yes');
  const order = reply.find(e => e.type === 'order_placed');
  expect(order?.order?.total_inr, 'No former order may be placed').toBeUndefined();
  expect((await viewCart(ctx)).total_inr).toBe(343);
});

it.each(['Feed four people under ₹1000, allergic to peanuts and dairy', 'Plan dinner for 4 people, no peanuts or dairy'])(
  'planner enforces the entire list or asks first — %s', async message => {
    const ctx = await fixture(message.startsWith('Feed') ? 'allergies' : 'avoid');
    const turn = await conversation(ctx);
    const events = await turn(message);
    const proposal = events.find(e => e.type === 'plan_proposed')?.proposal;
    if (!proposal) {
      expect(events.some(e => e.type === 'plan_form' || (e.type === 'text_delta' && e.text.includes('?')))).toBe(true);
      return;
    }
    const blocked = proposal.request.extra_diners.flatMap((d: { allergens: string[] }) => d.allergens);
    expect.soft(blocked).toEqual(expect.arrayContaining(['peanut', 'dairy']));
    for (const line of proposal.result.primary?.lines ?? []) {
      const [dish] = await ctx.db.select().from(dishes).where(eq(dishes.id, line.dish_id));
      expect(dish.allergens, line.dish_id).not.toBeNull();
      expect(dish.allergens?.filter(a => ['peanut', 'dairy'].includes(a)), line.dish_id).toEqual([]);
    }
  });

const lines = [{dish_id:'D1201',quantity:2},{dish_id:'D1206',quantity:2}];
it('leaving and reapplying a meal plan requires a fresh preview', async () => {
  const ctx = await fixture('repeat');
  const apply = async () => applyPlan(ctx, { restaurant_id:'R049', lines, plan:{ portions:4, cap_inr:1000, extra_diners:[] },
    on_conflict:'replace', expected_cart_version: cartVersion(await viewCart(ctx)) });
  await apply();
  const p = await previewOrder(ctx);
  expect(p.total_inr).toBe(830);
  await leavePlan(ctx);
  await apply();
  const outcome = await placeOrder(ctx, {confirmation_id:p.confirmation_id}).then(() => 'placed', () => 'rejected');
  expect(outcome).toBe('rejected');
  expect((await viewCart(ctx)).total_inr).toBe(830);
});

it('a frozen group needs new review when a price changes within budget', async () => {
  const ctx = await fixture('price');
  const {id} = await createGroup(ctx, {planned_portions:4,cap_inr:1000,restaurant_id:'R049',seed_lines:lines});
  const g = await getGroupView(ctx,id);
  expect(g.total_inr).toBe(830);
  await groupAction(ctx,id,g.revision,{action:'freeze'});
  await ctx.db.update(dishes).set({priceInr:250}).where(eq(dishes.id,'D1206'));
  try {
    const imported = await applyGroupToCart(ctx,id,{expected_revision:g.revision,
      expected_cart_version:cartVersion(await viewCart(ctx)),on_conflict:'replace'}).then(r => r.cart.total_inr, () => null);
    expect(imported).toBeNull();
    expect((await viewCart(ctx)).total_inr).toBe(0);
  } finally {
    await ctx.db.update(dishes).set({priceInr:231}).where(eq(dishes.id,'D1206'));
  }
});

it('a three-digit deadline is not a spending cap', () => {
  expect(parseSpendCap('within 120 minutes')).toEqual({ kind: 'none' });
});
it('a deadline before the real budget does not hide it', () => {
  expect(parseSpendCap('under 100 minutes with a budget of ₹800')).toEqual({ kind: 'set', maxTotalInr: 800 });
});
it('a party of 21 cannot silently become a party of 20', async () => {
  const ctx = await fixture('large');
  const turn = await conversation(ctx);
  const events = await turn('Feed 21 people under ₹9000');
  const proposal = events.find(e => e.type === 'plan_proposed')?.proposal;
  if (proposal) expect(proposal.request.portions).toBe(21);
  else expect(events.some(e => e.type === 'text_delta' && /20|21|limit|smaller|maximum/i.test(e.text))).toBe(true);
  expect((await viewCart(ctx)).total_inr).toBe(0);
});

it.each([
  ['spice', {max_spice: 0}],
  ['deadline', {max_eta_minutes: 10}],
  ['cuisine', {cuisine: 'Chinese'}],
] as const)('application checks the requested %s against current dishes', async (label, filter) => {
  const ctx = await fixture('apply-' + label);
  // R049 is North Indian. D1206 has spice 1 and prep 18 minutes before travel.
  const result = await applyPlan(ctx, {restaurant_id:'R049',lines,plan:{portions:4,cap_inr:1000,extra_diners:[],...filter},
    expected_cart_version:cartVersion(await viewCart(ctx))}).then(r=>r.cart.total_inr,()=>null);
  expect(result).toBeNull();
  expect((await viewCart(ctx)).total_inr).toBe(0);
});

