// Variants of the planner-language regressions (25 Dec 2026). In-memory PGlite, real catalog, real handlers.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { POST as propose } from '@/app/api/plan/propose/route';
import { addToCart, viewCart, currentCartVersion } from '@/domain/cart';
import { previewOrder } from '@/domain/preview';
import { applyPlan } from '@/domain/plan-service';
import { createGroup, getGroupView, groupAction } from '@/domain/groups';

let h: DbHandle;
beforeAll(async () => {
  h = await dbModule.createDb({ databaseUrl: '', pgliteDataDir: 'memory://' });
  await seedDatabase(h.db, loadDataset('real'));
}, 120000);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { await h?.close(); });


// Variants of tests/domain/planner-language.test.ts. Every assertion about safety reads the actual
// dish rows of the primary AND every alternative proposal, not only the parser output.
type City = 'Bengaluru' | 'Chennai' | 'Hyderabad';
const COORDS: Record<City, [number, number]> = { Bengaluru: [12.9716, 77.5946], Chennai: [13.0827, 80.2707], Hyderabad: [17.385, 78.4867] };
let seq = 0;
async function fixture(city: City = 'Bengaluru', diet: 'nonveg' | 'veg' = 'nonveg') {
  const db = h.db; const userId = `lang-${++seq}`;
  await db.insert(users).values({ id: userId, email: userId + '@example.invalid', passwordHash: 'x', name: userId, isEvalUser: true });
  const profile = { userId, address: city, city, lat: COORDS[city][0], lng: COORDS[city][1], diet, allergens: [] as string[], defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId, profile, now: new Date('2026-12-21T07:00:00Z') };
}
type Ctx = Awaited<ReturnType<typeof fixture>>;
type Ev = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function session(ctx: Ctx) {
  vi.stubEnv('GENIE_PROVIDER', 'mock');
  vi.stubEnv('FEATURE_PLANNER', '1');
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(ctx.db);
  const { token } = await createApiToken(ctx.db, ctx.userId, 'lang');
  const origin = 'http://localhost:39122';
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string | Request, opts?: RequestInit) => {
    const req = new Request(url, opts);
    if (req.url !== origin + '/mcp') throw Error('Only in-process MCP allowed');
    try { const b = JSON.parse(await req.clone().text()); if (b.method === 'tools/call') calls.push(b.params.name); } catch { /* not JSON */ }
    return mcp(req);
  });
  let state: Ev = {};
  const history: Array<{ role: string; content: string }> = [];
  const turn = async (message: string) => {
    const response = await chat(new NextRequest(origin + '/api/chat', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ message, state, history }) }));
    const events: Ev[] = (await response.text()).split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
    const done = events.find((e) => e.type === 'done')!;
    state = done.state ?? {};
    history.push({ role: 'user', content: message }, { role: 'assistant', content: done.reply });
    return { events, done, proposal: events.find((e) => e.type === 'plan_proposed')?.proposal, form: events.find((e) => e.type === 'plan_form') as Ev };
  };
  return { turn, token, calls, state: () => state };
}

/** Every dish of every option, as catalog rows. */
async function optionRows(ctx: Ctx, proposal: Ev) {
  const options = proposal?.result?.ok ? [proposal.result.primary, ...proposal.result.alternatives.map((a: Ev) => a.proposal)] : [];
  const rows = [];
  for (const o of options) for (const l of o.lines) {
    const [d] = await ctx.db.select().from(dishes).where(eq(dishes.id, l.dish_id));
    rows.push(d);
  }
  return { options: options.length, rows };
}
const orderCount = async (ctx: Ctx) => ((await ctx.db.execute(`SELECT COUNT(*)::int AS n FROM orders WHERE user_id = '${ctx.userId}'`)) as unknown as { rows: Array<{ n: number }> }).rows[0].n;

it.each([
  ['dairy', 'allergy: dairy'], ['dairy', 'Allergy : Milk'], ['dairy', 'lactose intolerant'],
  ['gluten', 'allergy: wheat'], ['soy', 'allergies: soya'], ['peanut', 'groundnut allergy'],
  ['tree_nut', 'allergy - tree nuts'], ['egg', 'no eggs'], ['shellfish', 'allergy: prawn'],
])('%s via "%s": no option contains it (real catalog, Bengaluru)', async (allergen, phrase) => {
  const ctx = await fixture('Bengaluru');
  const { turn } = await session(ctx);
  const { proposal } = await turn(`Plan dinner for 4 people, ${phrase}`);
  expect(proposal?.request.extra_diners.flatMap((d: Ev) => d.allergens)).toContain(allergen);
  const { options, rows } = await optionRows(ctx, proposal);
  expect(options).toBeGreaterThan(0);
  expect(rows.filter((d) => (d.allergens ?? []).includes(allergen)).map((d) => d.id)).toEqual([]);
  expect((await viewCart(ctx)).items).toEqual([]);
});

it('"allergy: dairy" and "allergic to dairy" give the same plan', async () => {
  const a = await fixture(); const b = await fixture();
  const pa = (await (await session(a)).turn('Plan dinner for 4 people, allergy: dairy')).proposal;
  const pb = (await (await session(b)).turn('Plan dinner for 4 people, allergic to dairy')).proposal;
  expect(pa.request).toEqual(pb.request);
  expect(pa.result.primary.lines).toEqual(pb.result.primary.lines);
});

it('"no meat" plans only veg or egg dishes', async () => {
  const ctx = await fixture('Chennai');
  const { proposal } = await (await session(ctx)).turn('Plan dinner for 4 people, no meat');
  const { options, rows } = await optionRows(ctx, proposal);
  expect(options).toBeGreaterThan(0);
  expect(rows.filter((d) => d.vegType === 'nonveg').map((d) => d.id)).toEqual([]);
});

it('a positive seafood request still plans seafood for an eligible user', async () => {
  const ctx = await fixture('Chennai');
  const { proposal } = await (await session(ctx)).turn('Seafood dinner for 4 people');
  expect(proposal.request.cuisine).toBe('seafood');
  expect(proposal.result.ok).toBe(true);
});

it.each([
  ['Plan dinner for 4 people, no seafood, North Indian preferred', 'north indian', ['fish', 'shellfish']],
  ['Plan dinner for 4 people, allergic to fish, milk and peanuts', null, ['dairy', 'fish', 'peanut']],
  ['Plan dinner for 4 people, seafood nahi chahiye', null, ['fish', 'shellfish']],
  ['Plan dinner for 4 people, allergic to kiwi and dairy', null, ['dairy', 'kiwi']],
])('unverifiable: "%s" asks, offers nothing actionable, keeps every understood rule', async (message, cuisine, allergens) => {
  const ctx = await fixture('Chennai');
  const { turn, calls } = await session(ctx);
  const { proposal, form, done } = await turn(message);
  expect(proposal).toBeUndefined();
  expect(done.reply).toMatch(/can't check/);
  expect(done.reply).not.toMatch(/leave (it|them) out/); // never invites dropping an allergy
  expect(form.prefill.cuisine).toBe(cuisine);
  expect([...new Set(form.prefill.extra_diners.flatMap((d: Ev) => d.allergens))].sort()).toEqual(allergens);
  expect(calls).toEqual([]);
  expect((await viewCart(ctx)).items).toEqual([]);
});

it('a negated cuisine is never planned for: "no Chinese food" asks which cuisine instead', async () => {
  const ctx = await fixture();
  const { proposal, done, form } = await (await session(ctx)).turn('Plan dinner for 4 people, no Chinese food');
  expect(proposal).toBeUndefined();
  expect(done.reply).toMatch(/Chinese/);
  expect(form.prefill.cuisine).toBeNull();
});

it('a clarification retires an earlier preview: a later "yes" orders nothing', async () => {
  const ctx = await fixture();
  const s = await session(ctx);
  await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
  const p = await s.turn('preview order');
  expect(s.state().previewConfirmationId ?? null).not.toBeNull();
  const ask = await s.turn('Plan dinner for 4 people, allergic to fish');
  expect(ask.proposal).toBeUndefined();
  expect(s.state().previewConfirmationId ?? null).toBeNull();
  await s.turn('yes');
  expect(s.calls).not.toContain('place_order');
  expect(await orderCount(ctx)).toBe(0);
  expect(p.done.reply).toMatch(/343/);
});

describe('manual form (POST /api/plan/propose)', () => {
  const call = async (ctx: Ctx, token: string, body: Ev) => (await propose(new NextRequest('http://localhost/api/plan/propose', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))).json() as Promise<Ev>;
  it('fish stays enforced on Find: refused for a non-veg meal, verified through diet for a vegetarian one', async () => {
    const ctx = await fixture('Chennai');
    const { token } = await session(ctx);
    const refused = await call(ctx, token, { portions: 4, cap_inr: null, extra_diners: [{ diet: 'nonveg', allergens: ['fish', 'dairy'] }] });
    expect(refused.result.ok).toBe(false);
    expect(refused.result.infeasible.code).toBe('unverifiable_allergen');
    expect(refused.result.infeasible.message).toMatch(/vegetarian/i);
    const veg = await call(ctx, token, { portions: 4, cap_inr: null, extra_diners: [{ diet: 'nonveg', allergens: ['fish', 'dairy'] }, { diet: 'veg', allergens: [] }] });
    const { options, rows } = await optionRows(ctx, veg);
    expect(options).toBeGreaterThan(0);
    expect(rows.filter((d) => d.vegType !== 'veg' || (d.allergens ?? []).includes('dairy')).map((d) => d.id)).toEqual([]);
  });
  it('kiwi is never assumed safe on Find', async () => {
    const ctx = await fixture();
    const { token } = await session(ctx);
    const r = await call(ctx, token, { portions: 4, cap_inr: null, extra_diners: [{ diet: 'nonveg', allergens: ['kiwi'] }] });
    expect(r.result?.ok ?? false).toBe(false);
  });
});

it('a dairy restriction survives plan → apply → group: a dairy dish is a visible conflict', async () => {
  const ctx = await fixture();
  const { proposal } = await (await session(ctx)).turn('Plan dinner for 4 people, allergy: dairy');
  const p = proposal.result.primary;
  const applied = await applyPlan(ctx, { restaurant_id: p.restaurant_id, lines: p.lines.map((l: Ev) => ({ dish_id: l.dish_id, quantity: l.quantity })),
    plan: proposal.request, expected_cart_version: await currentCartVersion(ctx, await viewCart(ctx)), expected_total_inr: p.total_inr });
  expect(applied.cart.total_inr).toBe(p.total_inr);
  // If the planned restaurant serves a dairy dish, adding it to the plan cart is refused.
  const [sameRestaurantDairy] = (await ctx.db.select().from(dishes).where(eq(dishes.restaurantId, p.restaurant_id))).filter((d) => (d.allergens ?? []).includes('dairy'));
  if (sameRestaurantDairy) await expect(addToCart(ctx, { dish_id: sameRestaurantDairy.id, quantity: 1 })).rejects.toMatchObject({ errorCode: expect.stringMatching(/ALLERG|PLAN|CONSTRAINT/) });
  expect((await viewCart(ctx)).total_inr).toBe(p.total_inr);
  // Plan → group carries the stated rules: D1054 (Dal Makhani, dairy) is a conflict that blocks approval.
  const { id } = await createGroup(ctx, { planned_portions: 4, cap_inr: null, restaurant_id: 'R043', reserved_diners: proposal.request.extra_diners,
    seed_lines: [{ dish_id: 'D1054', quantity: 4 }] });
  const g = await getGroupView(ctx, id);
  expect(g.conflicts.join(' ')).toMatch(/dairy/i);
  await expect(groupAction(ctx, id, g.revision, { action: 'freeze' })).rejects.toMatchObject({ errorCode: 'GROUP_NOT_READY' });
});

it('plan price check works both ways: higher and lower totals need a fresh review', async () => {
  const ctx = await fixture();
  const lines = [{ dish_id: 'D1201', quantity: 2 }, { dish_id: 'D1206', quantity: 2 }]; // ₹830
  const plan = { portions: 4, cap_inr: 1000, extra_diners: [] };
  for (const reviewed of [829, 831]) {
    await expect(applyPlan(ctx, { restaurant_id: 'R049', lines, plan, expected_cart_version: await currentCartVersion(ctx, await viewCart(ctx)), expected_total_inr: reviewed }))
      .rejects.toMatchObject({ errorCode: 'PLAN_CHANGED' });
  }
  expect((await viewCart(ctx)).items).toEqual([]);
  expect(previewOrder).toBeTypeOf('function');
});

// ---- Planner coverage review: negative dietary clauses, vegan, follow-ups after a valid plan ----
it.each([
  ['Hyderabad', 'one diner cannot have dairy', 'dairy'],
  ['Hyderabad', 'one guest can\u2019t eat gluten', 'gluten'],
  ['Chennai', "someone can't have peanuts", 'peanut'],
  ['Chennai', 'one must avoid eggs', 'egg'],
  ['Bengaluru', "he doesn't eat tree nuts", 'tree_nut'],
])('%s, "%s": no option contains %s (catalog rows, primary + alternatives)', async (city, clause, allergen) => {
  const ctx = await fixture(city as City);
  const { proposal } = await (await session(ctx)).turn(`Plan dinner for 4 people, ${clause}`);
  expect(proposal?.request.extra_diners.flatMap((d: Ev) => d.allergens)).toContain(allergen);
  const { options, rows } = await optionRows(ctx, proposal);
  expect(options).toBeGreaterThan(0);
  expect(rows.filter((d) => !Array.isArray(d.allergens) || d.allergens.includes(allergen)).map((d) => d.id)).toEqual([]);
  expect((await viewCart(ctx)).items).toEqual([]);
});

it('positive preference + negative clause: South Indian kept, dairy excluded on every option', async () => {
  const ctx = await fixture('Hyderabad');
  const { proposal } = await (await session(ctx)).turn("Plan a South Indian dinner for 4 people, one can't have dairy");
  expect(proposal.request.cuisine).toBe('south indian');
  const { options, rows } = await optionRows(ctx, proposal);
  expect(options).toBeGreaterThan(0);
  expect(rows.filter((d) => (d.allergens ?? []).includes('dairy')).map((d) => d.id)).toEqual([]);
});

it.each([
  ['Bengaluru', 'one vegan', ['vegan']],
  ['Hyderabad', "one vegan, one can't have peanuts", ['peanut', 'vegan']],
])('%s, "%s": vegan withheld with an explanation; supported rules kept', async (city, clause, kept) => {
  const ctx = await fixture(city as City);
  const { turn, calls } = await session(ctx);
  const { proposal, form, done } = await turn(`Plan dinner for 4 people, ${clause}`);
  expect(proposal).toBeUndefined();
  expect(done.reply).toMatch(/can't confirm a vegan meal/);
  expect([...new Set(form.prefill.extra_diners.flatMap((d: Ev) => d.allergens))].sort()).toEqual(kept);
  expect(calls).toEqual([]);
  expect((await viewCart(ctx)).items).toEqual([]);
});

it('the form never plans "vegan" as plain vegetarian', async () => {
  const ctx = await fixture('Hyderabad');
  const { token } = await session(ctx);
  const res = await propose(new NextRequest('http://localhost/api/plan/propose', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ portions: 4, cap_inr: null, extra_diners: [{ diet: 'veg', allergens: ['vegan'] }] }) }));
  const body = (await res.json()) as Ev;
  expect(body.result?.ok ?? false).toBe(false);
});

it('after a valid plan, an unresolved restriction leaves nothing actionable: no plan, "yes" orders nothing, cart unchanged', async () => {
  const ctx = await fixture();
  const s = await session(ctx);
  const first = await s.turn('Plan dinner for 4 people, allergy: dairy');
  expect(first.proposal?.result.ok).toBe(true);
  await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
  await s.turn('preview order');
  expect(s.state().previewConfirmationId ?? null).not.toBeNull();
  const before = await viewCart(ctx);
  const ask = await s.turn('Plan dinner for 4 people, one vegan');
  expect(ask.proposal).toBeUndefined();
  expect(ask.form).toBeDefined(); // the page replaces the old plan card with this empty form
  expect(s.state().previewConfirmationId ?? null).toBeNull();
  const yes = await s.turn('yes');
  expect(s.calls).not.toContain('place_order');
  expect(yes.done.reply).not.toMatch(/order placed/i);
  expect(await orderCount(ctx)).toBe(0);
  expect((await viewCart(ctx)).items).toEqual(before.items);
});
