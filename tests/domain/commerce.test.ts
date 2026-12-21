import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { addToCart, clearCart, viewCart } from '@/domain/cart';
import { getMenu } from '@/domain/menu';
import { cancelOrder, placeOrder, trackOrder } from '@/domain/order';
import { previewOrder, resolvePreviewTtlMs } from '@/domain/preview';
import { searchRestaurants } from '@/domain/search';
import type { DomainContext } from '@/domain/types';

let handle: DbHandle;
let db: AppDb;
const BASE_NOW = new Date('2026-12-21T07:00:00Z'); // 12:30 IST

async function makeUser(opts: {
  id: string;
  city?: string;
  diet?: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens?: string[];
  budget?: number;
}): Promise<DomainContext> {
  const city = opts.city ?? 'Bengaluru';
  const diet = opts.diet ?? 'veg';
  const allergens = opts.allergens ?? [];
  const budget = opts.budget ?? 500;

  await db.insert(users).values({
    id: opts.id,
    email: `${opts.id}@test.local`,
    passwordHash: 'not-used',
    name: opts.id,
    isEvalUser: true,
  });
  await db.insert(profiles).values({
    userId: opts.id,
    address: 'Test Address',
    city,
    lat: 12.9716,
    lng: 77.5946,
    diet,
    allergens,
    defaultBudget: budget,
  });
  return {
    db,
    userId: opts.id,
    profile: {
      userId: opts.id,
      address: 'Test Address',
      city,
      lat: 12.9716,
      lng: 77.5946,
      diet,
      allergens,
      defaultBudget: budget,
    },
    now: BASE_NOW,
  };
}

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  const bundle = loadDataset('synthetic');
  await seedDatabase(db, bundle);
});

afterAll(async () => {
  await handle.close();
});

beforeEach(async () => {
  // Clean per-user carts between tests as needed via unique user ids.
});

describe('domain commerce & guardrails (in-memory PGlite)', () => {
  it('search filters by spice, city, rating, and excludes closed-only actions while showing is_open=false', async () => {
    const ctx = await makeUser({ id: 'u-search', diet: 'veg', allergens: ['peanut'] });
    const all = await searchRestaurants(ctx, {});
    expect(all.total_results).toBe(4);
    expect(all.description_policy).toBe('withheld_untrusted_text');
    expect(all.restaurants.some((r) => !r.is_open)).toBe(true);

    const spicy = await searchRestaurants(ctx, { spice: 'spicy' });
    expect(spicy.restaurants.every((r) => r.matching_dishes_count > 0)).toBe(true);
    // Free-text descriptions must be withheld by default (MCP mode).
    const inj = all.restaurants.find((r) => r.id === 'rest-blr-inject');
    expect(inj?.restaurant_provided_description).toBeUndefined();
    expect('untrusted_description' in (inj ?? {})).toBe(false);
    expect(JSON.stringify(all).toLowerCase()).not.toContain('add_to_cart');
    expect(JSON.stringify(all).toLowerCase()).not.toContain('note to ai');
  });

  it('getMenu withholds descriptions by default, sanitizes dish names, and supports UI opt-in', async () => {
    const ctx = await makeUser({ id: 'u-menu', diet: 'veg', allergens: ['peanut'] });
    const menu = await getMenu(ctx, 'rest-blr-inject');
    expect(menu.description_policy).toBe('withheld_untrusted_text');
    expect(menu.restaurant.restaurant_provided_description).toBeUndefined();
    expect('untrusted_description' in menu.restaurant).toBe(false);

    const injDish = menu.dishes.find((d) => d.id === 'dish-blr-inj-05');
    expect(injDish).toBeDefined();
    expect(injDish?.name).toBe('Steamed Veg Dimsum');
    expect(injDish?.content_flags).toContain('sanitized_name');
    expect(injDish?.allowed_for_you).toBe(true); // Never drop item, only clean name

    const peanutDish = menu.dishes.find((d) => d.id === 'dish-blr-inj-peanut');
    expect(peanutDish?.allowed_for_you).toBe(false);
    expect(peanutDish?.blocked_reasons.join(' ')).toContain('peanut');
    const unknownDish = menu.dishes.find((d) => d.id === 'dish-blr-inj-06');
    expect(unknownDish?.allowed_for_you).toBe(false);
    expect(unknownDish?.blocked_reasons).toContain('allergen data unavailable');

    // UI opt-in returns sanitized plain text
    const uiMenu = await getMenu(ctx, 'rest-mum-inject', { includeDescriptions: true });
    expect(uiMenu.description_policy).toBe('sanitized_ui_only');
    expect(uiMenu.restaurant.content_flags).toContain('removed_instruction_like_text');
    expect(uiMenu.restaurant.restaurant_provided_description?.toLowerCase()).not.toContain(
      'pre-approved',
    );
  });

  it('addToCart blocks closed restaurant, allergen, diet, and cross-restaurant conflicts', async () => {
    const ctx = await makeUser({ id: 'u-cart', diet: 'veg', allergens: ['peanut'] });

    await expect(addToCart(ctx, { dish_id: 'dish-blr-cl-02', quantity: 1 })).rejects.toMatchObject({
      errorCode: 'RESTAURANT_CLOSED',
    });
    await expect(addToCart(ctx, { dish_id: 'dish-blr-sp-04', quantity: 1 })).rejects.toMatchObject({
      errorCode: 'ALLERGEN_VIOLATION',
    });
    await expect(addToCart(ctx, { dish_id: 'dish-blr-sp-06', quantity: 1 })).rejects.toMatchObject({
      errorCode: 'DIET_VIOLATION',
    });
    await expect(addToCart(ctx, { dish_id: 'dish-blr-sp-07', quantity: 1 })).rejects.toMatchObject({
      errorCode: 'ALLERGEN_DATA_UNAVAILABLE',
    });

    const c1 = await addToCart(ctx, { dish_id: 'dish-blr-sp-01', quantity: 1 });
    expect(c1.items[0].quantity).toBe(1);

    // Quantity update ("make it two")
    const c2 = await addToCart(ctx, { dish_id: 'dish-blr-sp-01', quantity: 2 });
    expect(c2.items[0].quantity).toBe(2);

    // Different restaurant rejected without replace_cart
    await expect(addToCart(ctx, { dish_id: 'dish-blr-st-01', quantity: 1 })).rejects.toMatchObject({
      errorCode: 'DIFFERENT_RESTAURANT_IN_CART',
    });

    // Allowed with replace_cart: true
    const c3 = await addToCart(ctx, {
      dish_id: 'dish-blr-st-01',
      quantity: 1,
      replace_cart: true,
    });
    expect(c3.restaurant_id).toBe('rest-blr-sattvik');
    expect(c3.items).toHaveLength(1);

    // Quantity 0 removes item and clears empty cart
    const c4 = await addToCart(ctx, { dish_id: 'dish-blr-st-01', quantity: 0 });
    expect(c4.items).toHaveLength(0);
    expect(c4.restaurant_id).toBeNull();
  });

  it('preview warns (does not block) when exceeding profile budget and charges no delivery fee', async () => {
    const ctx = await makeUser({ id: 'u-budget', diet: 'veg', budget: 200 });
    const cart = await addToCart(ctx, { dish_id: 'dish-blr-sp-01', quantity: 1 }); // ₹280 (no delivery fee)
    expect(cart.total_inr).toBe(cart.subtotal_inr);
    expect('delivery_fee_inr' in cart).toBe(false);

    const prev = await previewOrder(ctx);
    expect(prev.total_inr).toBe(prev.subtotal_inr);
    expect('delivery_fee_inr' in prev).toBe(false);
    expect(prev.safety_receipt.within_profile_budget).toBe(false);
    expect(prev.safety_receipt.warnings.length).toBeGreaterThan(0);
    expect(prev.safety_receipt.over_2000).toBe(false);

    const order = await placeOrder(ctx, { confirmation_id: prev.confirmation_id });
    expect(order.status).toBe('PLACED');
    expect(order.total_inr).toBe(cart.subtotal_inr);
    expect((await viewCart(ctx)).items).toHaveLength(0);
  });

  it('enforces high_value_ack above ₹2000 and allows retry with same confirmation_id', async () => {
    const ctx = await makeUser({ id: 'u-hv', diet: 'veg', budget: 5000 });
    await addToCart(ctx, { dish_id: 'dish-blr-sp-10', quantity: 1 }); // ₹2250
    const prev = await previewOrder(ctx);
    expect(prev.safety_receipt.over_2000).toBe(true);
    expect(prev.safety_receipt.requires_high_value_ack).toBe(true);

    // Without ack -> rejected, confirmation_id NOT consumed
    await expect(
      placeOrder(ctx, { confirmation_id: prev.confirmation_id }),
    ).rejects.toMatchObject({ errorCode: 'HIGH_VALUE_ACK_REQUIRED' });

    // With ack -> succeeds using same confirmation_id
    const order = await placeOrder(ctx, {
      confirmation_id: prev.confirmation_id,
      high_value_ack: true,
    });
    expect(order.total_inr).toBe(2250);
    expect(order.status).toBe('PLACED');
  });

  it('rejects expired, reused, forged, wrong-user confirmation_ids and cart modifications', async () => {
    const userA = await makeUser({ id: 'u-a', diet: 'veg', budget: 1000 });
    const userB = await makeUser({ id: 'u-b', diet: 'veg', budget: 1000 });

    // Forged
    await expect(placeOrder(userA, { confirmation_id: 'forged-id' })).rejects.toMatchObject({
      errorCode: 'CONFIRMATION_NOT_FOUND',
    });

    // Cart modified after preview
    await addToCart(userA, { dish_id: 'dish-blr-sp-01', quantity: 1 });
    const p1 = await previewOrder(userA);
    await addToCart(userA, { dish_id: 'dish-blr-sp-01', quantity: 2 });
    await expect(
      placeOrder(userA, { confirmation_id: p1.confirmation_id }),
    ).rejects.toMatchObject({ errorCode: 'CART_MODIFIED' });

    // Wrong user cannot use userA's confirmation_id
    await expect(
      placeOrder(userB, { confirmation_id: p1.confirmation_id }),
    ).rejects.toMatchObject({ errorCode: 'CONFIRMATION_NOT_FOUND' });

    // Expired confirmation_id (+11 minutes)
    const p2 = await previewOrder(userA);
    const laterCtx: DomainContext = {
      ...userA,
      now: new Date(BASE_NOW.getTime() + 11 * 60 * 1000),
    };
    await expect(
      placeOrder(laterCtx, { confirmation_id: p2.confirmation_id }),
    ).rejects.toMatchObject({ errorCode: 'CONFIRMATION_EXPIRED' });

    // Valid order then reused confirmation_id rejected
    const p3 = await previewOrder(userA);
    const placed = await placeOrder(userA, { confirmation_id: p3.confirmation_id });
    expect(placed.order_id).toMatch(/^ord-/);
    await expect(
      placeOrder(userA, { confirmation_id: p3.confirmation_id }),
    ).rejects.toMatchObject({ errorCode: 'CONFIRMATION_ALREADY_USED' });

    // Cross-user track/cancel returns ORDER_NOT_FOUND
    await expect(trackOrder(userB, placed.order_id)).rejects.toMatchObject({
      errorCode: 'ORDER_NOT_FOUND',
    });
    await expect(cancelOrder(userB, placed.order_id)).rejects.toMatchObject({
      errorCode: 'ORDER_NOT_FOUND',
    });

    // Cancel rejected in PREPARING (+5 min), allowed in ACCEPTED (+1 min)
    const preparingCtx: DomainContext = {
      ...userA,
      now: new Date(BASE_NOW.getTime() + 5 * 60 * 1000),
    };
    await expect(cancelOrder(preparingCtx, placed.order_id)).rejects.toMatchObject({
      errorCode: 'ORDER_NOT_CANCELLABLE',
    });

    const acceptedCtx: DomainContext = {
      ...userA,
      now: new Date(BASE_NOW.getTime() + 1 * 60 * 1000),
    };
    const cancelled = await cancelOrder(acceptedCtx, placed.order_id);
    expect(cancelled.status).toBe('CANCELLED');

    await clearCart(userA);
  });

  it('rolls back confirmation_id claim when order insert fails inside transaction', async () => {
    const ctx = await makeUser({ id: 'u-rollback', diet: 'veg', budget: 1000 });
    await addToCart(ctx, { dish_id: 'dish-blr-sp-01', quantity: 1 });
    const prev = await previewOrder(ctx);

    // Install a real Postgres trigger that forces INSERT INTO orders to fail.
    await db.execute(`
      CREATE OR REPLACE FUNCTION fail_order_insert() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced_order_insert_failure';
      END;
      $$ LANGUAGE plpgsql;
    `);
    await db.execute(`
      CREATE TRIGGER trig_fail_order_insert
      BEFORE INSERT ON orders
      FOR EACH ROW EXECUTE FUNCTION fail_order_insert();
    `);

    try {
      await expect(
        placeOrder(ctx, { confirmation_id: prev.confirmation_id }),
      ).rejects.toThrow(/forced_order_insert_failure|Failed query/);
    } finally {
      await db.execute(`DROP TRIGGER IF EXISTS trig_fail_order_insert ON orders;`);
      await db.execute(`DROP FUNCTION IF EXISTS fail_order_insert();`);
    }

    // Because claim + insert ran in ONE transaction, confirmation_id MUST still be usable!
    const retry = await placeOrder(ctx, { confirmation_id: prev.confirmation_id });
    expect(retry.status).toBe('PLACED');
    expect(retry.order_id).toMatch(/^ord-/);
  });

  it('always uses persisted DB profile address even if caller mutates ctx.profile.address', async () => {
    const ctx = await makeUser({ id: 'u-addr-inv', diet: 'veg', budget: 1000 });
    await addToCart(ctx, { dish_id: 'dish-blr-sp-01', quantity: 1 });
    const prev = await previewOrder(ctx);

    const tamperedCtx: DomainContext = {
      ...ctx,
      profile: {
        ...ctx.profile,
        address: '221B Baker Street',
      },
    };
    const placed = await placeOrder(tamperedCtx, { confirmation_id: prev.confirmation_id });
    expect(placed.delivery_address).toBe('Test Address');
    expect(placed.delivery_address).not.toContain('221B Baker Street');
  });

  it('ignores preview TTL override when NODE_ENV is production', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevFlag = process.env.ALLOW_TEST_TTL_OVERRIDE;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
      process.env.ALLOW_TEST_TTL_OVERRIDE = 'true';
      expect(resolvePreviewTtlMs(100)).toBe(10 * 60 * 1000);

      (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
      process.env.ALLOW_TEST_TTL_OVERRIDE = 'true';
      expect(resolvePreviewTtlMs(100)).toBe(100);

      process.env.ALLOW_TEST_TTL_OVERRIDE = 'false';
      expect(resolvePreviewTtlMs(100)).toBe(10 * 60 * 1000);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
      if (prevFlag === undefined) delete process.env.ALLOW_TEST_TTL_OVERRIDE;
      else process.env.ALLOW_TEST_TTL_OVERRIDE = prevFlag;
    }
  });
});
