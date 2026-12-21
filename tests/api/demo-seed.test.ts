import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST as login } from '@/app/api/auth/login/route';
import { loadDataset } from '@/data/adapter';
import { createDb, getDb } from '@/db/client';
import { carts, orders, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { seedDemoAccounts } from '@/db/seed-demo';

vi.mock('@/db/client', { spy: true });

it('seeds public logins and resets demo profiles and carts while preserving orders', async () => {
  const handle = await createDb({ pgliteDataDir: 'memory://' });
  try {
    const { db } = handle;
    vi.mocked(getDb).mockResolvedValue(db);
    await seedDatabase(db, loadDataset('synthetic'));
    await seedDemoAccounts(db);
    const [veg] = await db.select().from(users).where(eq(users.email, 'demo.veg@twiggy.app'));
    await db.update(profiles).set({ defaultBudget: 12 }).where(eq(profiles.userId, veg.id));
    await db.insert(carts).values({ userId: veg.id, restaurantId: 'rest-blr-spice' });
    await db.insert(orders).values({
      id: 'demo-existing-order', userId: veg.id, restaurantId: 'rest-blr-spice',
      totalInr: 280, prepTimeMin: 20, etaMinutes: 35, placedAt: new Date(),
    });

    await seedDemoAccounts(db);
    expect(await db.select().from(users)).toHaveLength(3);
    expect(await db.select().from(carts)).toHaveLength(0);
    expect(await db.select().from(orders)).toMatchObject([{ id: 'demo-existing-order', userId: veg.id }]);

    for (const [diet, allergen, city, budget] of [
      ['veg', 'peanut', 'Bengaluru', 500],
      ['jain', 'dairy', 'Mumbai', 400],
      ['nonveg', 'shellfish', 'Delhi', 800],
    ] as const) {
      const response = await login(new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'demo.' + diet + '@twiggy.app', password: 'TwiggyDemo2026!' }),
      }));
      expect(response.status).toBe(200);
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
      expect(await response.json()).toMatchObject({
        profile: { diet, allergens: [allergen], city, default_budget: budget },
      });
    }
  } finally {
    await handle.close();
  }
});
