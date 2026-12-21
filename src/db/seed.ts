import { loadDataset } from '../data/adapter';
import { closeDb, getDb, type AppDb } from './client';
import { dishes, restaurants } from './schema';
import type { DatasetBundle } from '../data/types';

export async function seedDatabase(db: AppDb, bundle: DatasetBundle): Promise<{
  source: string;
  restaurants: number;
  dishes: number;
}> {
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
          isTemporarilyClosed: r.isTemporarilyClosed,
          description: r.description,
        },
      });
  }

  for (const d of bundle.dishes) {
    await db
      .insert(dishes)
      .values({
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        description: d.description,
        priceInr: d.priceInr,
        isVeg: d.isVeg,
        isJain: d.isJain,
        containsEgg: d.containsEgg,
        spiceLevel: d.spiceLevel,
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
          isVeg: d.isVeg,
          isJain: d.isJain,
          containsEgg: d.containsEgg,
          spiceLevel: d.spiceLevel,
          allergens: d.allergens,
          tags: d.tags,
          category: d.category,
          isAvailable: d.isAvailable,
        },
      });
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
