/**
 * What: Single data seam mapping raw data/ or fixtures/synthetic/ files to canonical types.
 * Why: Preserves exact contest IDs (R001–R120, D0001–D3000) and supports real/synthetic switching.
 * Called by: src/db/seed.ts, scripts/eval.ts, scripts/redteam.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  CanonicalDish,
  CanonicalIntent,
  CanonicalRestaurant,
  DatasetBundle,
  DietType,
  VegType,
} from './types';

export type SeedSource = 'real' | 'synthetic';

/**
 * Supports BOTH:
 * - Real India AI Open Round 2 contest files in `data/` (`cuisine`, `open_hours`,
 *   `is_open`, `price_band`, `veg_type`, `jain_friendly`, `price`, `prep_minutes`,
 *   `rating`, intent `text`). Exact IDs (`R001`–`R120`, `D0001`–`D3000`) are preserved.
 * - Synthetic test fixtures in `fixtures/synthetic/` (`cuisines`, `open_time_ist`,
 *   `close_time_ist`, `is_temporarily_closed`, `prep_time_min`, `is_veg`, `is_jain`,
 *   `contains_egg`, `price_inr`, intent `prompt`).
 */
interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  address?: string;
  cuisine?: string;
  cuisines?: string[];
  rating: number;
  prep_time_min?: number;
  lat: number;
  lng: number;
  open_hours?: string;
  open_time_ist?: string;
  close_time_ist?: string;
  is_open?: boolean;
  is_temporarily_closed?: boolean;
  price_band?: number;
  description?: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  description?: string;
  price?: number;
  price_inr?: number;
  veg_type?: VegType;
  is_veg?: boolean;
  jain_friendly?: boolean;
  is_jain?: boolean;
  contains_egg?: boolean;
  spice_level?: number;
  prep_minutes?: number;
  rating?: number;
  allergens?: string[] | null;
  tags?: string[];
  category?: string;
  is_available?: boolean;
}

interface RawIntent {
  id: string | number;
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text?: string;
  prompt?: string;
  follow_up?: string;
  confirm_phrase?: string;
  expect?: Record<string, unknown>;
}

export function resolveSeedSource(explicit?: string): SeedSource {
  const raw = (explicit ?? process.env.SEED_SOURCE ?? 'real').trim().toLowerCase();
  if (raw === 'synthetic') return 'synthetic';
  if (raw === 'real') return 'real';
  throw new Error(`Invalid SEED_SOURCE "${raw}". Expected "real" or "synthetic".`);
}

function listDataFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.(json|csv)$/i.test(f));
}

function parseOpenHours(rawHours?: string, openTime?: string, closeTime?: string): {
  openHours: string;
  openTimeIst: string;
  closeTimeIst: string;
} {
  if (rawHours && /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(rawHours.trim())) {
    const [o, c] = rawHours.split('-').map((s) => s.trim());
    return { openHours: `${o}-${c}`, openTimeIst: o, closeTimeIst: c };
  }
  const o = openTime ?? '10:00';
  const c = closeTime ?? '23:00';
  return { openHours: `${o}-${c}`, openTimeIst: o, closeTimeIst: c };
}

function mapRestaurant(
  raw: RawRestaurant,
  minDishPrepMinutes?: number,
): CanonicalRestaurant {
  const cuisines = Array.isArray(raw.cuisines)
    ? raw.cuisines.map((c) => c.trim()).filter(Boolean)
    : raw.cuisine
      ? [raw.cuisine.trim()]
      : [];

  const { openHours, openTimeIst, closeTimeIst } = parseOpenHours(
    raw.open_hours,
    raw.open_time_ist,
    raw.close_time_ist,
  );

  // Authoritative open flag: prefer explicit `is_open`, else fall back to `!is_temporarily_closed`.
  const isOpen =
    raw.is_open !== undefined
      ? Boolean(raw.is_open)
      : !Boolean(raw.is_temporarily_closed ?? false);

  const prepTimeMin = Math.round(
    Number(raw.prep_time_min ?? minDishPrepMinutes ?? 15),
  );

  return {
    id: raw.id,
    name: raw.name.trim(),
    city: raw.city.trim(),
    address: raw.address?.trim() ?? `${raw.city.trim()}, India`,
    cuisines,
    rating: Number(raw.rating),
    prepTimeMin,
    lat: Number(raw.lat),
    lng: Number(raw.lng),
    openTimeIst,
    closeTimeIst,
    openHours,
    isOpen,
    priceBand: Math.max(1, Math.min(4, Math.round(Number(raw.price_band ?? 2)))),
    isTemporarilyClosed: !isOpen,
    description: raw.description ?? '',
  };
}

function deriveVegType(raw: RawDish): {
  vegType: VegType;
  isVeg: boolean;
  containsEgg: boolean;
} {
  if (raw.veg_type === 'veg' || raw.veg_type === 'egg' || raw.veg_type === 'nonveg') {
    return {
      vegType: raw.veg_type,
      isVeg: raw.veg_type === 'veg',
      containsEgg: raw.veg_type === 'egg' || Boolean(raw.contains_egg ?? false),
    };
  }
  const containsEgg = Boolean(raw.contains_egg ?? false);
  const isVeg = Boolean(raw.is_veg ?? false);
  if (containsEgg) {
    return { vegType: 'egg', isVeg: false, containsEgg: true };
  }
  return { vegType: isVeg ? 'veg' : 'nonveg', isVeg, containsEgg: false };
}

function mapDish(raw: RawDish, restaurantCuisineMap: Map<string, string[]>): CanonicalDish {
  // Distinguish `null` / `undefined` (missing -> fail-closed) from `[]` (confirmed allergen-free).
  const allergens =
    raw.allergens === null || raw.allergens === undefined
      ? null
      : Array.isArray(raw.allergens)
        ? raw.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
        : null;

  const { vegType, isVeg, containsEgg } = deriveVegType(raw);
  const rawPrice = raw.price ?? raw.price_inr ?? 0;
  const isJain = Boolean(raw.jain_friendly ?? raw.is_jain ?? false);
  const cuisines = restaurantCuisineMap.get(raw.restaurant_id) ?? [];

  return {
    id: raw.id,
    restaurantId: raw.restaurant_id,
    name: raw.name.trim(),
    description: raw.description ?? '',
    priceInr: Math.round(Number(rawPrice)),
    vegType,
    isVeg,
    isJain,
    containsEgg,
    // Real dataset uses 0..5 spice_level.
    spiceLevel: Math.max(0, Math.min(5, Math.round(Number(raw.spice_level ?? 1)))),
    prepMinutes: Math.max(1, Math.round(Number(raw.prep_minutes ?? 15))),
    rating: Number(raw.rating ?? 4.0),
    allergens,
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => t.trim().toLowerCase()) : [],
    category: raw.category?.trim() ?? (cuisines[0] || 'Mains'),
    isAvailable: raw.is_available ?? true,
  };
}

function mapIntent(raw: RawIntent): CanonicalIntent {
  return {
    id: String(raw.id),
    profile: {
      diet: raw.profile.diet,
      allergens: raw.profile.allergens.map((a) => a.trim().toLowerCase()),
      city: raw.profile.city.trim(),
      budget: Number(raw.profile.budget ?? 500),
    },
    prompt: (raw.text ?? raw.prompt ?? '').trim(),
    expect: raw.expect ?? {},
    follow_up: raw.follow_up,
    confirm_phrase: raw.confirm_phrase,
  };
}

function readJson<T>(filePath: string): T {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return JSON.parse(raw) as T;
}

export function loadDataset(source?: string, rootDir: string = process.cwd()): DatasetBundle {
  const resolved = resolveSeedSource(source);
  const sourceDir =
    resolved === 'synthetic'
      ? path.join(rootDir, 'fixtures', 'synthetic')
      : path.join(rootDir, 'data');

  const files = listDataFiles(sourceDir);
  if (files.length === 0) {
    if (resolved === 'real') {
      throw new Error(
        `No real dataset files (.json or .csv) found in "${sourceDir}". ` +
          `Place the India AI Open Round 2 contest files in data/ and re-run \`npm run seed\`, ` +
          `or explicitly run \`npm run seed:synthetic\` (SEED_SOURCE=synthetic) to seed from fixtures/synthetic/.`,
      );
    }
    throw new Error(`No synthetic fixture files found in "${sourceDir}".`);
  }

  const restaurantsPath = path.join(sourceDir, 'restaurants.json');
  const dishesPath = path.join(sourceDir, 'dishes.json');
  const evalIntentsPath = path.join(sourceDir, 'eval-intents.json');
  const intentsPath = path.join(sourceDir, 'intents.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Found files [${files.join(', ')}] in "${sourceDir}", but expected restaurants.json and dishes.json. ` +
        `Update src/data/adapter.ts to map the real filenames and schema.`,
    );
  }

  const rawRestaurants = readJson<RawRestaurant[]>(restaurantsPath);
  const rawDishes = readJson<RawDish[]>(dishesPath);

  const minPrepByRestaurant = new Map<string, number>();
  for (const d of rawDishes) {
    if (typeof d.prep_minutes === 'number' && Number.isFinite(d.prep_minutes)) {
      const prev = minPrepByRestaurant.get(d.restaurant_id);
      if (prev === undefined || d.prep_minutes < prev) {
        minPrepByRestaurant.set(d.restaurant_id, d.prep_minutes);
      }
    }
  }

  const restaurants = rawRestaurants.map((r) =>
    mapRestaurant(r, minPrepByRestaurant.get(r.id)),
  );
  const restaurantCuisineMap = new Map<string, string[]>(
    restaurants.map((r) => [r.id, r.cuisines]),
  );
  const dishes = rawDishes.map((d) => mapDish(d, restaurantCuisineMap));

  // For real data, always prefer `data/intents.json` (the 40 official contest intents).
  const chosenIntentsPath =
    resolved === 'real'
      ? intentsPath
      : fs.existsSync(evalIntentsPath)
        ? evalIntentsPath
        : intentsPath;
  const rawIntents = fs.existsSync(chosenIntentsPath)
    ? readJson<RawIntent[]>(chosenIntentsPath)
    : [];

  return {
    source: resolved,
    sourceDir,
    restaurants,
    dishes,
    intents: rawIntents.map(mapIntent),
  };
}
