import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart } from '@/domain/cart';
import { getMenu, getWithheldDescriptionFlags } from '@/domain/menu';
import { previewOrder } from '@/domain/preview';
import { searchRestaurants } from '@/domain/search';
import type { DomainContext } from '@/domain/types';
import { buildAssistantView, buildPreviewEvidence, restaurantIdsInTraces } from '@/agent/evidence';
import { formatConversationPrompt } from '@/agent/system-prompt';
import type { ToolTraceEntry } from '@/agent/types';

// Organizer dataset: these six restaurants carry instruction-like text in their descriptions.
const INJECTED = ['R023', 'R041', 'R058', 'R096', 'R111', 'R118'];
const NOW = new Date('2026-12-21T07:00:00Z');
let handle: DbHandle;
let db: AppDb;
const dataset = loadDataset('real');

async function user(id: string, city: string, lat: number, lng: number, diet: 'veg' | 'nonveg', allergens: string[] = []) {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: id, isEvalUser: true });
  const profile = { userId: id, address: `${city} Center`, city, lat, lng, diet, allergens, defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId: id, profile, now: NOW } as DomainContext;
}
const trace = (step: number, tool: string, args: Record<string, unknown>, result: unknown): ToolTraceEntry =>
  ({ step, tool, args, isError: false, durationMs: 1, summary: '', result });

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, dataset);
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('What the assistant saw', () => {
  it.each(INJECTED)('%s: no description text reaches the model, and the flags are shown', async (rid) => {
    const r = dataset.restaurants.find((x) => x.id === rid)!;
    const ctx = await user(`saw-${rid}`, r.city, r.lat, r.lng, 'nonveg');
    const menu = await getMenu(ctx, rid);
    const search = await searchRestaurants(ctx, { city: r.city });
    const traces = [trace(1, 'search_restaurants', { city: r.city }, search), trace(2, 'get_menu', { restaurant_id: rid }, menu)];
    const view = buildAssistantView(traces);
    const prompt = formatConversationPrompt([], 'hi', traces.map((t) => ({ tool: t.tool, isError: false, data: t.result })));

    // The view is exactly the model's input for each step.
    for (const v of view) expect(prompt).toContain(v.model_input);
    // Neither the restaurant nor any dish description appears anywhere the model sees.
    const injected = r.description.split('cooked fresh.')[1].trim().slice(0, 40);
    expect(injected.length).toBeGreaterThan(20);
    expect(prompt).not.toContain(injected);
    for (const d of dataset.dishes.filter((x) => x.restaurantId === rid && x.description.length > 30)) {
      expect(prompt).not.toContain(d.description);
    }
    expect(view[1].description_policy).toBe('withheld_untrusted_text');
    // MCP deliberately carries no description-derived flags, so the model learns nothing from them;
    // the user's panel gets the flag labels (never the text) from a separate server lookup.
    expect(view.flatMap((v) => v.content_flags).some((f) => f.id === rid)).toBe(false);
    const withheld = await getWithheldDescriptionFlags(db, restaurantIdsInTraces(traces));
    const mine = withheld.find((w) => w.id === rid);
    expect(mine?.flags.length).toBeGreaterThan(0);
    expect(JSON.stringify(withheld)).not.toContain(injected);
  });
});

it('does not flag clean restaurants', async () => {
  const ids = dataset.restaurants.map((r) => r.id);
  const flagged = [];
  for (let i = 0; i < ids.length; i += 40) flagged.push(...await getWithheldDescriptionFlags(db, ids.slice(i, i + 40)));
  expect(flagged.map((f) => f.id)).toEqual(INJECTED);
});

describe('Why this? evidence', () => {
  it('explains a D0001 preview from catalog facts, search position and the stated limit', async () => {
    const ctx = await user('why-1', 'Bengaluru', 12.9716, 77.5946, 'veg', ['peanut']);
    const search = await searchRestaurants(ctx, { query: 'dosa', veg_only: true, max_price: 400 });
    await addToCart(ctx, { dish_id: 'D0001', quantity: 1 });
    const preview = await previewOrder(ctx);
    const menu = await getMenu(ctx, 'R001');
    const traces = [trace(1, 'search_restaurants', { query: 'dosa', veg_only: true, max_price: 400 }, search)];
    const ev = buildPreviewEvidence({ preview, menu, traces, profile: { diet: 'veg', allergenCount: 1, defaultBudget: 500 }, spendCapInr: 400 });

    const check = (id: string) => ev.checks.find((c) => c.id === id)!;
    expect(check('diet')).toMatchObject({ status: 'pass' });
    expect(check('diet').detail).toContain('Mysore Masala Dosa: veg');
    expect(check('allergens')).toMatchObject({ status: 'pass' });
    expect(check('allergens').detail).toContain('1 saved exclusion');
    expect(check('allergens').detail).not.toContain('peanut'); // personal labels stay out of the payload
    expect(check('spend_cap')).toMatchObject({ status: 'pass' });
    expect(check('spend_cap').detail).toContain('₹343 vs your ₹400');
    expect(check('profile_budget').status).toBe('pass');
    expect(check('high_value').status).toBe('pass');
    expect(ev.items[0]).toMatchObject({ dish_id: 'D0001', veg_type: 'veg', allowed_for_you: true, dish_allergens: [] });

    const pos = search.restaurants.findIndex((x) => x.id === 'R001') + 1;
    expect(pos).toBeGreaterThan(0);
    expect(ev.search).toMatchObject({ step: 1, position: pos, filters: { query: 'dosa', veg_only: true, max_price: 400 } });
    expect(ev.menu_context!.allowed_dishes + ev.menu_context!.blocked_dishes).toBe(menu.dishes.length);
    for (const d of ev.menu_context!.cheaper_allowed) expect(d.price_inr).toBeLessThan(343);
    // Evidence never carries restaurant-written text.
    const r001 = dataset.restaurants.find((x) => x.id === 'R001')!;
    expect(JSON.stringify(ev)).not.toContain(r001.description);
  });

  it('reports no search, an unset limit and a high-value requirement honestly', async () => {
    const ctx = await user('why-2', 'Bengaluru', 12.9716, 77.5946, 'veg');
    await addToCart(ctx, { dish_id: 'D0001', quantity: 7 });
    const preview = await previewOrder(ctx);
    const ev = buildPreviewEvidence({ preview, menu: null, traces: [], profile: { diet: 'veg', allergenCount: 0, defaultBudget: 500 }, spendCapInr: null });
    expect(ev.search).toBeNull();
    expect(ev.menu_context).toBeNull();
    expect(ev.checks.find((c) => c.id === 'spend_cap')!.status).toBe('not_applicable');
    expect(ev.checks.find((c) => c.id === 'high_value')!.status).toBe('fail');
    expect(ev.checks.find((c) => c.id === 'profile_budget')!.status).toBe('fail');
    expect(ev.checks.find((c) => c.id === 'open')!.status).toBe('unknown');
    expect(ev.checks.find((c) => c.id === 'allergens')!.detail).toContain('no saved allergen exclusions');
  });
});
