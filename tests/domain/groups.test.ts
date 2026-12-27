import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { cartConstraints, groupInvites, orders, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart, cartVersion, clearCart, viewCart } from '@/domain/cart';
import {
  abandonGroup, applyGroupToCart, createGroup, createInvite, getGroupView, groupAction, inspectInvite, joinGroup, revokeInvites, suggestForGroup,
} from '@/domain/groups';
import { placeOrder } from '@/domain/order';
import { previewOrder } from '@/domain/preview';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const NOW = new Date('2026-12-21T07:00:00Z'); // 12:30 IST, R049 open
const SEED = [{ dish_id: 'D1201', quantity: 2 }, { dish_id: 'D1206', quantity: 2 }]; // R049 Jeera Rice ₹184, Paneer Butter Masala ₹231 (dairy)

async function user(id: string, opts: { diet?: 'veg' | 'jain' | 'nonveg'; allergens?: string[] } = {}): Promise<DomainContext> {
  await db.insert(users).values({ id, email: `${id}@t.local`, passwordHash: 'x', name: `Name ${id}`, isEvalUser: true });
  const profile = { userId: id, address: `${id} secret street`, city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: opts.diet ?? 'veg', allergens: opts.allergens ?? [], defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId: id, profile, now: NOW };
}
const orderCount = async (uid: string) => (await db.select({ n: count() }).from(orders).where(eq(orders.userId, uid)))[0].n;
async function setup(tag: string, guestOpts: Parameters<typeof user>[1] = {}) {
  const host = await user(`${tag}-host`);
  const guest = await user(`${tag}-guest`, guestOpts);
  const { id } = await createGroup(host, { planned_portions: 4, cap_inr: 1000, restaurant_id: 'R049', seed_lines: SEED, alias: 'Meera' });
  const v = await getGroupView(host, id);
  const { token } = await createInvite(host, id, v.revision);
  await joinGroup(guest, token, { alias: 'Ravi', use_profile_restrictions: true });
  return { host, guest, id, token };
}
const rev = async (ctx: DomainContext, id: string) => (await getGroupView(ctx, id)).revision;
async function readyFreezeApply(host: DomainContext, guest: DomainContext, id: string) {
  await groupAction(guest, id, await rev(guest, id), { action: 'ready', ready: true });
  await groupAction(host, id, await rev(host, id), { action: 'freeze' });
  return applyGroupToCart(host, id, { expected_revision: await rev(host, id), expected_cart_version: cartVersion(await viewCart(host)), on_conflict: 'replace' });
}

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await seedDatabase(db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

describe('group drafts', () => {
  it('join, contribute and see the same proposal; payloads stay private; other accounts see nothing', async () => {
    const { host, guest, id } = await setup('g1', { allergens: ['peanut'] });
    await groupAction(guest, id, await rev(guest, id), { action: 'contribute', dish_id: 'D1201', quantity: 1 });
    const hv = await getGroupView(host, id);
    const gv = await getGroupView(guest, id);
    expect(hv.lines).toEqual(gv.lines);
    expect(hv.lines.find((l) => l.dish_id === 'D1201')).toMatchObject({ quantity: 3, from: [{ alias: 'Meera', quantity: 2 }, { alias: 'Ravi', quantity: 1 }] });
    expect(hv.total_inr).toBe(3 * 184 + 2 * 231);
    expect(hv).toMatchObject({ joined_count: 2, reserved_portions: 2, planned_portions: 4 });
    const json = JSON.stringify([hv, gv]);
    for (const secret of ['peanut', 'secret street', '@t.local', 'Name g1', 'g1-guest', 'g1-host']) expect(json).not.toContain(secret);
    expect(gv.members.find((m) => m.alias === 'Ravi')).toMatchObject({ has_restrictions: true, is_you: true });
    const unnamed = await createGroup(host, { planned_portions: 2, cap_inr: null, restaurant_id: 'R049' });
    expect((await getGroupView(host, unnamed.id)).members[0].alias).toBe('Host'); // never the account name
    expect((await viewCart(guest)).items).toEqual([]); // the guest's own cart is untouched
    const stranger = await user('g1-stranger');
    await expect(getGroupView(stranger, id)).rejects.toMatchObject({ errorCode: 'GROUP_NOT_FOUND' });
  });

  it('guests can change only their own requests and cannot run host actions', async () => {
    const { host, guest, id } = await setup('g2');
    const v = await getGroupView(guest, id);
    const hostLine = v.contributions.find((c) => !c.is_yours)!;
    await expect(groupAction(guest, id, v.revision, { action: 'decline', contribution_id: hostLine.id })).rejects.toMatchObject({ errorCode: 'HOST_ONLY' });
    await expect(groupAction(guest, id, v.revision, { action: 'freeze' })).rejects.toMatchObject({ errorCode: 'HOST_ONLY' });
    await expect(createInvite(guest, id, v.revision)).rejects.toMatchObject({ errorCode: 'HOST_ONLY' });
    await expect(applyGroupToCart(guest, id, { expected_revision: v.revision, expected_cart_version: 'x' })).rejects.toMatchObject({ errorCode: 'HOST_ONLY' });
    // A guest setting a quantity on D1201 edits the guest's own request, never the host's.
    await groupAction(guest, id, v.revision, { action: 'contribute', dish_id: 'D1201', quantity: 5 });
    const after = await getGroupView(host, id);
    expect(after.contributions.filter((c) => c.dish_id === 'D1201').map((c) => [c.alias, c.quantity]).sort()).toEqual([['Meera', 2], ['Ravi', 5]]);
  });

  it('revoked and invalid invites cannot be used; joining is idempotent and needs consent', async () => {
    const { host, id, token } = await setup('g3');
    const late = await user('g3-late');
    await expect(joinGroup(late, token, { alias: 'L', use_profile_restrictions: false })).rejects.toMatchObject({ errorCode: 'CONSENT_REQUIRED' });
    await revokeInvites(host, id);
    await expect(joinGroup(late, token, { alias: 'L', use_profile_restrictions: true })).rejects.toMatchObject({ errorCode: 'INVITE_INVALID' });
    await expect(inspectInvite(db, 'not-a-real-token-123456789', NOW)).rejects.toMatchObject({ errorCode: 'INVITE_INVALID' });
    const fresh = await createInvite(host, id, await rev(host, id));
    expect((await db.select().from(groupInvites).where(eq(groupInvites.groupId, id))).every((i) => i.tokenHash !== fresh.token && i.tokenHash.length === 64)).toBe(true);
    const a = await joinGroup(late, fresh.token, { alias: 'L', use_profile_restrictions: true });
    const b = await joinGroup(late, fresh.token, { alias: 'L', use_profile_restrictions: true });
    expect([a.already_member, b.already_member]).toEqual([false, true]);
    expect((await getGroupView(host, id)).joined_count).toBe(3);
  });

  it('simultaneous edits: the second stale write gets GROUP_CHANGED and both survive after retry; same dish sums within the ceiling', async () => {
    const { host, guest, id } = await setup('g4');
    const r = await rev(host, id);
    await groupAction(guest, id, r, { action: 'contribute', dish_id: 'D1201', quantity: 1 });
    await expect(groupAction(host, id, r, { action: 'contribute', dish_id: 'D1206', quantity: 3 })).rejects.toMatchObject({ errorCode: 'GROUP_CHANGED', view: { revision: r + 1 } });
    await groupAction(host, id, r + 1, { action: 'contribute', dish_id: 'D1206', quantity: 3 });
    const v = await getGroupView(host, id);
    expect(v.lines.map((l) => [l.dish_id, l.quantity])).toEqual([['D1201', 3], ['D1206', 3]]);
    await expect(groupAction(guest, id, v.revision, { action: 'contribute', dish_id: 'D1206', quantity: 48 })).rejects.toMatchObject({ errorCode: 'QUANTITY_LIMIT' });
  });

  it('a stricter meal restriction turns paneer into an explicit conflict, blocks freezing, and readiness resets', async () => {
    const { host, guest, id } = await setup('g5');
    await groupAction(guest, id, await rev(guest, id), { action: 'ready', ready: true });
    expect((await getGroupView(host, id)).members.find((m) => m.alias === 'Ravi')!.ready).toBe(true);
    await groupAction(guest, id, await rev(guest, id), { action: 'set_extras', extra_diet: null, extra_allergens: ['dairy'] });
    const v = await getGroupView(host, id);
    expect(v.members.find((m) => m.alias === 'Ravi')!.ready).toBe(false); // material edit resets approvals
    const paneer = v.contributions.find((c) => c.dish_id === 'D1206')!;
    expect(paneer.conflicts.join()).toContain('does not suit at least one diner (lists dairy)');
    expect(v.menu.find((d) => d.dish_id === 'D1206')!.suits_everyone).toBe(false);
    expect(v.menu.find((d) => d.dish_id === 'D1201')!.suits_everyone).toBe(true);
    await expect(groupAction(host, id, v.revision, { action: 'freeze' })).rejects.toMatchObject({ errorCode: 'GROUP_NOT_READY' });
    // Host resolves explicitly: the request is declined but stays visible.
    await groupAction(host, id, v.revision, { action: 'decline', contribution_id: paneer.id });
    const v2 = await getGroupView(guest, id);
    expect(v2.contributions.find((c) => c.id === paneer.id)!.status).toBe('declined');
    expect(v2.conflicts).toEqual([]);
  });

  it('imports atomically and idempotently, locks the cart, and a group-ready action is never a yes', async () => {
    const { host, guest, id } = await setup('g6');
    await addToCart(host, { dish_id: 'D0001', quantity: 1 }); // unrelated ordinary cart
    await groupAction(guest, id, await rev(guest, id), { action: 'ready', ready: true });
    await groupAction(host, id, await rev(host, id), { action: 'freeze' });
    const r = await rev(host, id);
    const v0 = cartVersion(await viewCart(host));
    await expect(applyGroupToCart(host, id, { expected_revision: r, expected_cart_version: v0 })).rejects.toMatchObject({ errorCode: 'CART_CONFLICT' });
    expect((await viewCart(host)).items.map((i) => i.dish_id)).toEqual(['D0001']);
    const first = await applyGroupToCart(host, id, { expected_revision: r, expected_cart_version: v0, on_conflict: 'replace' });
    const second = await applyGroupToCart(host, id, { expected_revision: r, expected_cart_version: first.cart_version, on_conflict: 'replace' });
    expect(first.cart.items.map((i) => [i.dish_id, i.quantity])).toEqual([['D1201', 2], ['D1206', 2]]);
    expect(second.already_applied).toBe(true);
    expect(second.cart).toEqual(first.cart);
    expect(await orderCount(host.userId)).toBe(0);
    // Locked against every ordinary edit path, from any client.
    await expect(addToCart(host, { dish_id: 'D1201', quantity: 1 })).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    await expect(addToCart(host, { dish_id: 'D0001', quantity: 1, replace_cart: true })).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    await expect(addToCart(host, { dish_id: 'D1206', quantity: 0 })).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    await expect(clearCart(host)).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    expect(await orderCount(guest.userId)).toBe(0);
  });

  it('a failed second line rolls back the entire import, including the old cart replacement', async () => {
    const { host, guest, id } = await setup('g7');
    await addToCart(host, { dish_id: 'D0001', quantity: 1 });
    await db.execute(`CREATE OR REPLACE FUNCTION fail_d1206() RETURNS trigger AS $$ BEGIN
      IF NEW.dish_id = 'D1206' AND NEW.user_id = 'g7-host' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;`);
    await db.execute('CREATE TRIGGER fail_d1206_t BEFORE INSERT ON cart_items FOR EACH ROW EXECUTE FUNCTION fail_d1206();');
    try {
      await expect(readyFreezeApply(host, guest, id)).rejects.toBeTruthy();
    } finally {
      await db.execute('DROP TRIGGER fail_d1206_t ON cart_items;');
    }
    expect((await viewCart(host)).items.map((i) => [i.dish_id, i.quantity])).toEqual([['D0001', 1]]);
    expect(await db.select().from(cartConstraints).where(eq(cartConstraints.userId, host.userId))).toEqual([]);
    expect((await getGroupView(host, id)).status).toBe('frozen');
  });

  it('a stricter diner profile or a membership change after preview blocks checkout', async () => {
    const { host, guest, id } = await setup('g8');
    await readyFreezeApply(host, guest, id);
    const p = await previewOrder(host);
    await db.update(profiles).set({ allergens: ['gluten'] }).where(eq(profiles.userId, guest.userId)); // stricter, same dishes
    await expect(placeOrder(host, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    await expect(previewOrder(host)).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    await db.update(profiles).set({ allergens: [] }).where(eq(profiles.userId, guest.userId));
    const p2 = await previewOrder(host);
    await groupAction(guest, id, await rev(guest, id), { action: 'leave' }); // dish list unchanged
    await expect(placeOrder(host, { confirmation_id: p2.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    expect(await orderCount(host.userId)).toBe(0);
    expect((await getGroupView(host, id)).status).toBe('open');
  });

  it('a stale ordinary preview cannot place an identical-looking group cart', async () => {
    const { host, guest, id } = await setup('g9');
    await addToCart(host, { dish_id: 'D1201', quantity: 2 });
    await addToCart(host, { dish_id: 'D1206', quantity: 2 });
    const ordinary = await previewOrder(host);
    await readyFreezeApply(host, guest, id); // same lines, now a group cart
    await expect(placeOrder(host, { confirmation_id: ordinary.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
  });

  it('two concurrent confirmations yield one order; above ₹2,000 needs the ack; guests see only "placed"', async () => {
    const host = await user('g10-host');
    const guest = await user('g10-guest');
    const { id } = await createGroup(host, { planned_portions: 10, cap_inr: null, restaurant_id: 'R049', seed_lines: [{ dish_id: 'D1206', quantity: 10 }] });
    const { token } = await createInvite(host, id, await rev(host, id));
    await joinGroup(guest, token, { alias: 'G', use_profile_restrictions: true });
    await readyFreezeApply(host, guest, id);
    const p = await previewOrder(host);
    expect(p.total_inr).toBe(2310);
    await expect(placeOrder(host, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'HIGH_VALUE_ACK_REQUIRED' });
    const results = await Promise.allSettled([
      placeOrder(host, { confirmation_id: p.confirmation_id, high_value_ack: true }),
      placeOrder(host, { confirmation_id: p.confirmation_id, high_value_ack: true }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await orderCount(host.userId)).toBe(1);
    expect(await orderCount(guest.userId)).toBe(0);
    const gv = await getGroupView(guest, id);
    const hv = await getGroupView(host, id);
    expect(gv.order).toEqual({ placed: true });
    expect(hv.order?.order_id).toMatch(/^ord-/);
    expect(await db.select().from(cartConstraints).where(eq(cartConstraints.userId, host.userId))).toEqual([]);
  });

  it('abandoning clears only the imported group cart; an unrelated cart survives abandoning a draft', async () => {
    const a = await setup('g11');
    await addToCart(a.host, { dish_id: 'D0001', quantity: 1 });
    await abandonGroup(a.host, a.id);
    expect((await viewCart(a.host)).items.map((i) => i.dish_id)).toEqual(['D0001']);
    const b = await setup('g12');
    await readyFreezeApply(b.host, b.guest, b.id);
    expect((await abandonGroup(b.host, b.id)).cart_cleared).toBe(true);
    expect((await viewCart(b.host)).items).toEqual([]);
    await addToCart(b.host, { dish_id: 'D0001', quantity: 1 }); // ordinary again
    await expect(joinGroup(await user('g12-late'), (await createInvite(b.host, b.id, await rev(b.host, b.id)).catch(() => ({ token: 'x'.repeat(32) }))).token, { alias: 'x', use_profile_restrictions: true })).rejects.toBeTruthy();
  });

  it('host-stated rules for unjoined people carry over from the plan and are enforced until explicitly cleared', async () => {
    const host = await user('g14-host');
    const { id } = await createGroup(host, { planned_portions: 4, cap_inr: 1000, restaurant_id: 'R049', seed_lines: [{ dish_id: 'D1201', quantity: 2 }],
      reserved_diners: [{ diet: 'jain', allergens: [] }, { diet: 'nonveg', allergens: ['peanut'] }] });
    let v = await getGroupView(host, id);
    expect(v.reserved_rules).toEqual({ count: 2, labels: ['jain', 'avoid peanut'] });
    const notJain = v.menu.find((d) => d.veg_type === 'veg' && !d.suits_everyone);
    expect(notJain).toBeDefined(); // a veg dish that is not Jain-friendly is excluded for the reserved Jain diner
    await groupAction(host, id, v.revision, { action: 'contribute', dish_id: notJain!.dish_id, quantity: 1 });
    v = await getGroupView(host, id);
    expect(v.conflicts.join(' ')).toContain('does not suit at least one diner');
    const guest = await user('g14-guest');
    await joinGroup(guest, (await createInvite(host, id, v.revision)).token, { alias: 'G', use_profile_restrictions: true });
    expect((await getGroupView(guest, id)).reserved_rules).toEqual({ count: 2, labels: null }); // guests never see the labels
    v = await getGroupView(host, id);
    v = (await groupAction(host, id, v.revision, { action: 'settings', clear_reserved_rules: true }))!;
    expect(v.reserved_rules.count).toBe(0);
    expect(v.menu.find((d) => d.dish_id === notJain!.dish_id)!.suits_everyone).toBe(true);
  });

  it('the host can re-plan for everyone after a new restriction; a restaurant switch leaves guests\' old requests as visible conflicts', async () => {
    const host = await user('g15-host');
    const guest = await user('g15-guest');
    const { id } = await createGroup(host, { planned_portions: 4, cap_inr: 1000, restaurant_id: 'R049', seed_lines: SEED,
      reserved_diners: [{ diet: 'jain', allergens: [] }, { diet: 'nonveg', allergens: ['peanut'] }] });
    await joinGroup(guest, (await createInvite(host, id, await rev(host, id))).token, { alias: 'G', use_profile_restrictions: true });
    await groupAction(guest, id, await rev(guest, id), { action: 'contribute', dish_id: 'D1201', quantity: 1 });
    await groupAction(guest, id, await rev(guest, id), { action: 'set_extras', extra_diet: null, extra_allergens: ['dairy'] });
    await expect(suggestForGroup(guest, id)).rejects.toMatchObject({ errorCode: 'HOST_ONLY' });
    const s = await suggestForGroup(host, id);
    expect(s.ok).toBe(true);
    const lines = s.primary!.lines;
    const v0 = await getGroupView(host, id);
    const after = (await groupAction(host, id, v0.revision, { action: 'adopt_plan', restaurant_id: s.primary!.restaurant_id, lines: lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity })) }))!;
    // The host's own requests are the plan; nothing in it conflicts with anyone.
    for (const c of after.contributions.filter((c) => c.is_yours)) expect(c.conflicts).toEqual([]);
    expect(after.restaurant!.id).toBe(s.primary!.restaurant_id);
    const guestReq = after.contributions.find((c) => !c.is_yours)!;
    if (s.primary!.restaurant_id !== 'R049') expect(guestReq.conflicts.join()).toContain("not on this restaurant's menu");
    // A tampered plan is re-validated and refused.
    await expect(groupAction(host, id, after.revision, { action: 'adopt_plan', restaurant_id: 'R049', lines: [{ dish_id: 'D1206', quantity: 4 }] })).rejects.toMatchObject({ errorCode: 'PLAN_INVALID' });
  });

  it('reopening keeps the cart locked and blocks checkout until re-applied', async () => {
    const { host, guest, id } = await setup('g13');
    await readyFreezeApply(host, guest, id);
    const p = await previewOrder(host);
    await groupAction(host, id, await rev(host, id), { action: 'reopen' });
    await expect(addToCart(host, { dish_id: 'D1201', quantity: 1 })).rejects.toMatchObject({ errorCode: 'GROUP_CART_LOCKED' });
    await expect(placeOrder(host, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });
    // Readiness for the new version is required again.
    await expect(groupAction(host, id, await rev(host, id), { action: 'freeze' })).rejects.toMatchObject({ errorCode: 'GROUP_NOT_READY' });
  });
});
