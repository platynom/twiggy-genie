import { inArray, notInArray } from 'drizzle-orm';
import { loadDataset } from '../data/adapter';
import { closeDb, getDb, type AppDb } from './client';
import { carts, dishes, orderPreviews, orders, restaurants } from './schema';
import type { DatasetBundle } from '../data/types';

export async function seedDatabase(db: AppDb, bundle: DatasetBundle): Promise<{
  source: string;
  restaurants: number;
  dishes: number;
}> {
  // When seeding the real contest dataset, remove stale non-bundle rows (e.g. previous
  // synthetic fixture rows) so the DB holds EXACTLY 120 restaurants and 3,000 dishes.
  if (bundle.source === 'real' && bundle.restaurants.length > 0) {
    const validIds = bundle.restaurants.map((r) => r.id);
    const stale = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(notInArray(restaurants.id, validIds));
    if (stale.length > 0) {
      const staleIds = stale.map((r) => r.id);
      await db.delete(orders).where(inArray(orders.restaurantId, staleIds));
      await db.delete(orderPreviews).where(inArray(orderPreviews.restaurantId, staleIds));
      await db.delete(carts).where(inArray(carts.restaurantId, staleIds));
      await db.delete(restaurants).where(inArray(restaurants.id, staleIds));
    }
  }

  for (const r of bundle.restaurants) {
    const cityNormalized = r.city.trim().replace(/\s+/g, ' ').toLowerCase();
    await db
      .insert(restaurants)
      .values({
        id: r.id,
        name: r.name,
        city: r.city,
        cityNormalized,
        address: r.address,
        cuisines: r.cuisines,
        rating: r.rating,
        prepTimeMin: r.prepTimeMin,
        lat: r.lat,
        lng: r.lng,
        openTimeIst: r.openTimeIst,
        closeTimeIst: r.closeTimeIst,
        openHours: r.openHours,
        isOpen: r.isOpen,
        priceBand: r.priceBand,
        isTemporarilyClosed: r.isTemporarilyClosed,
        description: r.description,
      })
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: r.name,
          city: r.city,
          cityNormalized,
          address: r.address,
          cuisines: r.cuisines,
          rating: r.rating,
          prepTimeMin: r.prepTimeMin,
          lat: r.lat,
          lng: r.lng,
          openTimeIst: r.openTimeIst,
          closeTimeIst: r.closeTimeIst,
          openHours: r.openHours,
          isOpen: r.isOpen,
          priceBand: r.priceBand,
          isTemporarilyClosed: r.isTemporarilyClosed,
          description: r.description,
        },
      });
  }

  // Batch dish upserts for fast seeding of 3,000 rows on both PGlite and Neon.
  const BATCH_SIZE = 100;
  for (let i = 0; i < bundle.dishes.length; i += BATCH_SIZE) {
    const slice = bundle.dishes.slice(i, i + BATCH_SIZE);
    for (const d of slice) {
      await db
        .insert(dishes)
        .values({
          id: d.id,
          restaurantId: d.restaurantId,
          name: d.name,
          description: d.description,
          priceInr: d.priceInr,
          vegType: d.vegType,
          isVeg: d.isVeg,
          isJain: d.isJain,
          containsEgg: d.containsEgg,
          spiceLevel: d.spiceLevel,
          prepMinutes: d.prepMinutes,
          rating: d.rating,
          allergens: d.allergens,
          tags: d.tags,
          category: d.category,
          isAvailable: d.isAvailable,
        })
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: d.restaurantId,
            name: d.name,
            description: d.description,
            priceInr: d.priceInr,
            vegType: d.vegType,
            isVeg: d.isVeg,
            isJain: d.isJain,
            containsEgg: d.containsEgg,
            spiceLevel: d.spiceLevel,
            prepMinutes: d.prepMinutes,
            rating: d.rating,
            allergens: d.allergens,
            tags: d.tags,
            category: d.category,
            isAvailable: d.isAvailable,
          },
        });
    }
  }

  return {
    source: bundle.source,
    restaurants: bundle.restaurants.length,
    dishes: bundle.dishes.length,
  };
}

async function main() {
  const sourceArg = process.argv.find((a) => a.startsWith('--source='))?.split('=')[1];
  const bundle = loadDataset(sourceArg);

  try {
    const db = await getDb();
    const counts = await seedDatabase(db, bundle);
    console.log(
      `Seeded "${counts.source}" dataset from ${bundle.sourceDir}: ` +
        `${counts.restaurants} restaurants, ${counts.dishes} dishes, ${bundle.intents.length} intents loaded.`,
    );
  } finally {
    await closeDb();
  }
}

const isDirectRun =
  process.argv[1]?.replace(/\\/g, '/').endsWith('src/db/seed.ts') ?? false;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[seed error] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
