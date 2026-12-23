import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as mint } from '@/app/api/eval/token/route';
import { POST as createGroupRoute } from '@/app/api/groups/route';
import { GET as viewRoute } from '@/app/api/groups/[id]/route';
import { POST as inviteRoute } from '@/app/api/groups/[id]/invites/route';
import { POST as abandonRoute } from '@/app/api/groups/[id]/abandon/route';
import { POST as joinRoute } from '@/app/api/groups/join/route';
import { POST as proposeRoute } from '@/app/api/plan/propose/route';
import { DELETE as leavePlanRoute } from '@/app/api/plan/attached/route';
import { GET as flagsRoute } from '@/app/api/flags/route';
import { createDb, getDb, type DbHandle } from '@/db/client';
import { loadDataset } from '@/data/adapter';
import { seedDatabase } from '@/db/seed';
import { getAuthFromBearer } from '@/lib/auth';
import { addToCart, cartVersion, viewCart } from '@/domain/cart';
import { setCartConstraints } from '@/domain/cart-constraints';
import { applyGroupToCart, createGroup, getGroupView, groupAction } from '@/domain/groups';
import { placeOrder } from '@/domain/order';
import { previewOrder } from '@/domain/preview';
import type { DomainContext } from '@/domain/types';

vi.mock('@/db/client', { spy: true });
let handle: DbHandle;
const saved = { ...process.env };
const NOW = new Date('2026-12-21T07:00:00Z');

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  vi.mocked(getDb).mockResolvedValue(handle.db);
  await seedDatabase(handle.db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });
afterEach(() => { process.env = { ...saved }; });

async function account(): Promise<{ token: string; ctx: DomainContext }> {
  const res = await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }));
  const { token } = await res.json();
  const auth = (await getAuthFromBearer(handle.db, token))!;
  return { token, ctx: { db: handle.db, userId: auth.user.id, profile: auth.profile, now: NOW } };
}
const req = (url: string, token: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe('features switched off', () => {
  it('reports every flag off and disables creation, invites, joining and planning', async () => {
    Object.assign(process.env, { FEATURE_CART_SYNC: '0', FEATURE_WHY_THIS: '0', FEATURE_ASSISTANT_SAW: '0', FEATURE_PLANNER: '0', FEATURE_GROUPS: 'false' });
    expect(Object.values(await flagsRoute().json()).every((v) => v === false)).toBe(true);
    const { token } = await account();
    expect((await createGroupRoute(req('/api/groups', token, 'POST', { planned_portions: 2, cap_inr: null, restaurant_id: 'R049' }))).status).toBe(404);
    expect((await inviteRoute(req('/api/groups/x/invites', token, 'POST', { expected_revision: 1 }), params('x'))).status).toBe(404);
    expect((await joinRoute(req('/api/groups/join', token, 'POST', { alias: 'a', use_profile_restrictions: true }))).status).toBe(404);
    expect((await proposeRoute(req('/api/plan/propose', token, 'POST', { portions: 2, cap_inr: null, extra_diners: [] }))).status).toBe(404);
  });

  it('an existing imported group cart keeps every protection and can still be viewed and abandoned', async () => {
    const host = await account();
    const { id } = await createGroup(host.ctx, { planned_portions: 2, cap_inr: 1000, restaurant_id: 'R049', seed_lines: [{ dish_id: 'D1201', quantity: 2 }] });
    const v = await getGroupView(host.ctx, id);
    await groupAction(host.ctx, id, v.revision, { action: 'freeze' });
    await applyGroupToCart(host.ctx, id, { expected_revision: v.revision, expected_cart_version: cartVersion(await viewCart(host.ctx)) });

    process.env.FEATURE_GROUPS = '0';
    process.env.FEATURE_PLANNER = '0';
    await expect(addToCart(host.ctx, { dish_id: 'D0001', quantity: 1, replace_cart: true })).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    const p = await previewOrder(host.ctx);
    await handle.db.execute(`UPDATE groups SET status = 'open', revision = revision + 1 WHERE id = '${id}'`); // a reopen while the switch is off
    await expect(placeOrder(host.ctx, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    expect((await viewRoute(req(`/api/groups/${id}`, host.token), params(id))).status).toBe(200);
    const ab = await abandonRoute(req(`/api/groups/${id}/abandon`, host.token, 'POST'), params(id));
    expect(await ab.json()).toEqual({ cart_cleared: true });
    expect((await viewCart(host.ctx)).items).toEqual([]);
  });

  it('a meal-plan cart keeps its rules with the planner off and can still be left', async () => {
    const u = await account();
    await addToCart(u.ctx, { dish_id: 'D1201', quantity: 1 });
    await setCartConstraints(u.ctx, { source: 'plan', portions: 1, capInr: 200, diners: [{ diet: 'jain', allergens: [] }] });
    process.env.FEATURE_PLANNER = '0';
    await expect(addToCart(u.ctx, { dish_id: 'D1201', quantity: 2 })).rejects.toMatchObject({ errorCode: 'BUDGET_EXCEEDED' });
    expect(await (await leavePlanRoute(req('/api/plan/attached', u.token, 'DELETE'))).json()).toEqual({ left: true });
    await addToCart(u.ctx, { dish_id: 'D1201', quantity: 2 });
  });
});
