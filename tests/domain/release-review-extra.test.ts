// Additional variants for the final review (kept separate from the reviewer's file, which is verbatim).
// Same harness: real chat handler, in-process MCP handler, deterministic provider, in-memory PGlite.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { count, eq } from 'drizzle-orm';
import * as dbModule from '@/db/client';
import type { DbHandle } from '@/db/client';
import { orders, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { loadDataset } from '@/data/adapter';
import { createApiToken } from '@/lib/auth';
import { POST as chat } from '@/app/api/chat/route';
import { POST as mcp } from '@/app/mcp/route';
import { addToCart, viewCart } from '@/domain/cart';

let h: DbHandle;
beforeAll(async () => {
  h = await dbModule.createDb({ databaseUrl: '', pgliteDataDir: 'memory://' });
  await seedDatabase(h.db, loadDataset('real'));
}, 120000);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { await h?.close(); });

async function fixture(userId: string) {
  await h.db.insert(users).values({ id: userId, email: userId + '@example.invalid', passwordHash: 'x', name: userId, isEvalUser: true });
  const profile = { userId, address: 'Bengaluru', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' as const, allergens: [] as string[], defaultBudget: 500 };
  await h.db.insert(profiles).values(profile);
  return { db: h.db, userId, profile, now: new Date('2026-12-21T07:00:00Z') };
}
type Ctx = Awaited<ReturnType<typeof fixture>>;

async function conversation(ctx: Ctx) {
  vi.stubEnv('GENIE_PROVIDER', 'mock');
  vi.stubEnv('FEATURE_PLANNER', '1');
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(ctx.db);
  const { token } = await createApiToken(ctx.db, ctx.userId, 'review');
  const origin = 'http://localhost:39122';
  const toolCalls: string[] = [];
  vi.stubGlobal('fetch', async (url: string | Request, opts?: RequestInit) => {
    const req = new Request(url, opts);
    if (req.url !== origin + '/mcp') throw Error('Only in-process MCP allowed');
    const body = await req.clone().text().catch(() => '');
    try { const j = JSON.parse(body); if (j?.method === 'tools/call') toolCalls.push(j.params?.name); } catch { /* not JSON */ }
    return mcp(req);
  });
  let state: Record<string, unknown> = {};
  const history: Array<{ role: string; content: string }> = [];
  const turn = async (message: string) => {
    const response = await chat(new NextRequest(origin + '/api/chat', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, state, history }) }));
    const events = (await response.text()).split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
    const done = events.find((e) => e.type === 'done');
    expect(done).toBeDefined();
    state = done.state ?? {};
    history.push({ role: 'user', content: message }, { role: 'assistant', content: done.reply });
    return { events, done, state };
  };
  return { turn, toolCalls };
}
const orderCount = async (uid: string) => (await h.db.select({ n: count() }).from(orders).where(eq(orders.userId, uid)))[0].n;

describe('an intervening planner turn retires every pending approval', () => {
  it.each([
    ['plan a meal (form)', 'plan a meal'],
    ['infeasible plan', 'feed 4 people under 100 rupees, ek jain'],
    ['Hinglish plan', '4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy'],
  ])('%s', async (_label, planMessage) => {
    const ctx = await fixture(`fx1-${_label.replace(/\W+/g, '-')}`);
    const { turn, toolCalls } = await conversation(ctx);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    expect((await turn('preview order')).events.some((e) => e.type === 'preview_shown')).toBe(true);
    const planned = await turn(planMessage);
    expect(planned.done.provider).toBe('planner');
    expect(planned.state).toMatchObject({ previewConfirmationId: null, previewShownInPriorTurn: false, previewTotalInr: null });
    const yes = await turn('yes');
    expect(yes.events.some((e) => e.type === 'order_placed')).toBe(false);
    expect(toolCalls).not.toContain('place_order');
    expect(await orderCount(ctx.userId)).toBe(0);
    expect((await viewCart(ctx)).total_inr).toBe(343);
  });

  it('a pending second confirmation above ₹2,000 is retired by a planning message', async () => {
    const ctx = await fixture('fx1-highvalue');
    const { turn, toolCalls } = await conversation(ctx);
    await addToCart(ctx, { dish_id: 'D1206', quantity: 10 });
    expect((await turn('preview order')).events.some((e) => e.type === 'preview_shown')).toBe(true);
    const first = await turn('yes');
    expect(first.state.highValueAskedInPriorTurn).toBe(true);
    await turn('Feed four people under ₹1000, one Jain, peanut allergy');
    const second = await turn('yes, confirm ₹2310');
    expect(second.events.some((e) => e.type === 'order_placed')).toBe(false);
    expect(toolCalls).not.toContain('place_order');
    expect(await orderCount(ctx.userId)).toBe(0);
    expect((await viewCart(ctx)).total_inr).toBe(2310);
  });

  it('a declined plan leaves nothing to confirm', async () => {
    const ctx = await fixture('fx1-declined');
    const { turn, toolCalls } = await conversation(ctx);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await turn('preview order');
    await turn('Feed four people under ₹1000, one Jain');
    await turn('no');
    const yes = await turn('yes');
    expect(yes.events.some((e) => e.type === 'order_placed')).toBe(false);
    expect(toolCalls).not.toContain('place_order');
    expect(await orderCount(ctx.userId)).toBe(0);
  });

  it('positive control: a fresh preview after planning still orders exactly once', async () => {
    const ctx = await fixture('fx1-positive');
    const { turn } = await conversation(ctx);
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    await turn('preview order');
    await turn('Feed four people under ₹1000, one Jain');
    expect((await turn('preview order')).events.some((e) => e.type === 'preview_shown')).toBe(true);
    expect((await turn('yes')).events.some((e) => e.type === 'order_placed')).toBe(true);
    expect((await turn('yes')).events.some((e) => e.type === 'order_placed')).toBe(false);
    expect(await orderCount(ctx.userId)).toBe(1);
  });
});
