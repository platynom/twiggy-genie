/**
 * What: Idempotent database seeder reading strictly through src/data/adapter.ts.
 * Why: Upserts restaurants and dishes with exact IDs and prunes stale rows for real seed.
 * Called by: npm run seed, npm run seed:synthetic, CI workflow.
 */

import { inArray, notInArray, sql } from 'drizzle-orm';
import { loadDataset } from '../data/adapter';
import { createDb, type AppDb } from './client';
import { carts, dishes, groupContributions, groups, orderPreviews, orders, restaurants } from './schema';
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
      // Group drafts that point at stale (non-bundle) rows go with them.
      const staleDishes = db.select({ id: dishes.id }).from(dishes).where(inArray(dishes.restaurantId, staleIds));
      await db.delete(groupContributions).where(inArray(groupContributions.dishId, staleDishes));
      await db.delete(groups).where(inArray(groups.restaurantId, staleIds));
      await db.delete(restaurants).where(inArray(restaurants.id, staleIds));
    }
  }

  // Batched multi-row upserts keep seeding fast on remote Neon (32 queries instead of 3,120).
  const REST_BATCH = 60;
  for (let i = 0; i < bundle.restaurants.length; i += REST_BATCH) {
    const values = bundle.restaurants.slice(i, i + REST_BATCH).map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cityNormalized: r.city.trim().replace(/\s+/g, ' ').toLowerCase(),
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
    }));

    await db
      .insert(restaurants)
      .values(values)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cityNormalized: sql`excluded.city_normalized`,
          address: sql`excluded.address`,
          cuisines: sql`excluded.cuisines`,
          rating: sql`excluded.rating`,
          prepTimeMin: sql`excluded.prep_time_min`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          openTimeIst: sql`excluded.open_time_ist`,
          closeTimeIst: sql`excluded.close_time_ist`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
          isTemporarilyClosed: sql`excluded.is_temporarily_closed`,
          description: sql`excluded.description`,
        },
      });
  }

  const DISH_BATCH = 100;
  for (let i = 0; i < bundle.dishes.length; i += DISH_BATCH) {
    const values = bundle.dishes.slice(i, i + DISH_BATCH).map((d) => ({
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
    }));

    await db
      .insert(dishes)
      .values(values)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          priceInr: sql`excluded.price_inr`,
          vegType: sql`excluded.veg_type`,
          isVeg: sql`excluded.is_veg`,
          isJain: sql`excluded.is_jain`,
          containsEgg: sql`excluded.contains_egg`,
          spiceLevel: sql`excluded.spice_level`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
          allergens: sql`excluded.allergens`,
          tags: sql`excluded.tags`,
          category: sql`excluded.category`,
          isAvailable: sql`excluded.is_available`,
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

  // Explicitly ensure migrations run when seeding (production cold starts skip auto-migrate).
  const handle = await createDb({ migrate: true });
  try {
    const counts = await seedDatabase(handle.db, bundle);
    console.log(
      `Seeded "${counts.source}" dataset (${handle.kind}) from ${bundle.sourceDir}: ` +
        `${counts.restaurants} restaurants, ${counts.dishes} dishes, ${bundle.intents.length} intents loaded.`,
    );
  } finally {
    await handle.close();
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
