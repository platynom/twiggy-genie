import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDb, type AppDb } from '@/db/client';
import { carts, profiles, users } from '@/db/schema';
import { getStaticCityCentroid } from '@/domain/eta';
import { hashPassword } from '@/lib/auth';

const publicDemoPassword = 'TwiggyDemo2026!';
const demoAccounts = [
  { email: 'demo.veg@twiggy.app', name: 'Veg Demo', diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', defaultBudget: 500 },
  { email: 'demo.jain@twiggy.app', name: 'Jain Demo', diet: 'jain', allergens: ['dairy'], city: 'Mumbai', defaultBudget: 400 },
  { email: 'demo.nonveg@twiggy.app', name: 'Nonveg Demo', diet: 'nonveg', allergens: ['shellfish'], city: 'Delhi', defaultBudget: 800 },
];

export async function seedDemoAccounts(db: AppDb): Promise<void> {
  const passwordHash = await hashPassword(publicDemoPassword);
  await db.transaction(async (tx) => {
    for (const { email, name, ...profile } of demoAccounts) {
      const [user] = await tx.insert(users)
        .values({ id: randomUUID(), email, name, passwordHash })
        .onConflictDoUpdate({ target: users.email, set: { name, passwordHash, isEvalUser: false } })
        .returning({ id: users.id });
      const centroid = getStaticCityCentroid(profile.city);
      const values = {
        ...profile,
        address: profile.city + ' City Center',
        lat: centroid?.lat ?? null,
        lng: centroid?.lng ?? null,
        updatedAt: new Date(),
      };
      await tx.insert(profiles)
        .values({ userId: user.id, ...values })
        .onConflictDoUpdate({ target: profiles.userId, set: values });
      await tx.delete(carts).where(eq(carts.userId, user.id));
    }
  });
}

async function main() {
  await import('@/lib/load-env');
  const handle = await createDb({ migrate: true });
  try {
    await seedDemoAccounts(handle.db);
    console.log('Seeded 3 demo accounts (' + handle.kind + '). Profiles and carts reset.');
  } finally {
    await handle.close();
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('src/db/seed-demo.ts')) {
  main().catch(() => {
    console.error('[seed:demo] Seeding failed. Check the database connection and migrations.');
    process.exitCode = 1;
  });
}
