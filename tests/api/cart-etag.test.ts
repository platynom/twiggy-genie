import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/cart/route';
import { POST as mint } from '@/app/api/eval/token/route';
import { createDb, getDb, type DbHandle } from '@/db/client';
import { loadDataset } from '@/data/adapter';
import { seedDatabase } from '@/db/seed';
import { getAuthFromBearer } from '@/lib/auth';
import { addToCart } from '@/domain/cart';

vi.mock('@/db/client', { spy: true });
let handle: DbHandle;
beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  vi.mocked(getDb).mockResolvedValue(handle.db);
  await seedDatabase(handle.db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

const get = (token: string, etag?: string) => GET(new NextRequest('http://localhost/api/cart', {
  headers: { Authorization: `Bearer ${token}`, ...(etag ? { 'If-None-Match': etag } : {}) },
}));

it('answers 304 for an unchanged cart and a new ETag after an edit from another client', async () => {
  const { token } = await (await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }))).json();
  const first = await get(token);
  expect(first.status).toBe(200);
  const etag = first.headers.get('etag')!;
  expect(etag).toMatch(/^"empty\./);
  expect((await first.json()).cart_version).toBe(etag.slice(1, -1));
  expect((await get(token, etag)).status).toBe(304);

  const auth = await getAuthFromBearer(handle.db, token);
  await addToCart({ db: handle.db, userId: auth!.user.id, profile: auth!.profile }, { dish_id: 'D0001', quantity: 1 });
  const changed = await get(token, etag);
  expect(changed.status).toBe(200);
  expect(changed.headers.get('etag')).not.toBe(etag);
  const body = await changed.json();
  expect(body.total_inr).toBe(343);
  expect((await get(token, changed.headers.get('etag')!)).status).toBe(304);
});

it('rejects requests without auth', async () => {
  const res = await GET(new NextRequest('http://localhost/api/cart'));
  expect(res.status).toBe(401);
});
