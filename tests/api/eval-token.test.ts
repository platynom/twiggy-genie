import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/eval/token/route';
import { createDb, getDb, type DbHandle } from '@/db/client';
import { loadDataset } from '@/data/adapter';
import { seedDatabase } from '@/db/seed';
import { getAuthFromBearer } from '@/lib/auth';
import { searchRestaurants } from '@/domain/search';

vi.mock('@/db/client', { spy: true });
let handle: DbHandle;

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  vi.mocked(getDb).mockResolvedValue(handle.db);
  await seedDatabase(handle.db, loadDataset('synthetic'));
});
afterAll(async () => { await handle?.close(); });

function post(body: string) {
  return POST(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body }));
}

it.each([
  [' VeG ', 'veg'], [' VEGETARIAN ', 'veg'], ['pure veg', 'veg'],
  ['non-veg', 'nonveg'], ['non veg', 'nonveg'], ['NONVEG', 'nonveg'], ['non-vegetarian', 'nonveg'],
  ['egg', 'eggetarian'], ['eggetarian', 'eggetarian'], ['eggitarian', 'eggetarian'], [' jain ', 'jain'],
])('normalizes diet %s and supplies defaults', async (diet, normalized) => {
  const result = await post(JSON.stringify({ diet, city: '  bengaluru ' }));
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body.profile).toMatchObject({ diet: normalized, allergens: [], city: 'Bengaluru', budget: 500 });
  expect(body.profile.lat).toEqual(expect.any(Number));
  expect(body.profile.lng).toEqual(expect.any(Number));
});

it.each([
  [' Groundnut, Paneer ', ' 0 ', ['dairy', 'peanut'], 0],
  [['nuts', 'peanut'], 3_000_000_000.5, ['peanut', 'tree_nut'], 3_000_000_000.5],
])('persists normalized allergens and budget and issues a fresh bearer token', async (allergens, budget, expected, amount) => {
  const input = JSON.stringify({ diet: 'veg', allergens, city: 'New Atlantis', budget });
  const one = await (await post(input)).json();
  const two = await (await post(input)).json();
  expect(one.user_id).not.toBe(two.user_id);
  expect(one.token).not.toBe(two.token);
  const auth = await getAuthFromBearer(handle.db, one.token);
  expect(auth?.profile).toMatchObject({
    city: 'New Atlantis', lat: null, lng: null, allergens: expected, defaultBudget: amount,
  });
  const result = await searchRestaurants({ db: handle.db, userId: one.user_id, profile: auth!.profile });
  expect(result).toMatchObject({ city: 'New Atlantis', total_results: 0, restaurants: [] });
  expect(result.next_step).toContain('Bengaluru');
});

it.each([
  ['{', 400, 'INVALID_JSON'],
  ['{"diet":"unknown"}', 400, 'INVALID_DIET'],
  ['{"diet":"veg","budget":-1}', 422, 'INVALID_BUDGET'],
  ['{"diet":"veg","budget":"nope"}', 422, 'INVALID_BUDGET'],
])('rejects %s with HTTP %s', async (input, status, errorCode) => {
  const response = await post(input);
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error_code: errorCode });
});

it.each([
  ['tree-nuts, shell fish, mustard'],
  [['tree-nuts', 'shell fish', 'mustard']],
])('normalises hyphenated/spaced allergens from %j and reports unknown ones', async (allergens) => {
  const result = await post(JSON.stringify({ diet: 'veg', city: 'Bengaluru', allergens }));
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body.profile.allergens).toEqual(['mustard', 'shellfish', 'tree_nut']);
  expect(body.unrecognized_allergens).toEqual(['mustard']);
});
