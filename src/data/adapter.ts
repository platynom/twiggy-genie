import fs from 'node:fs';
import path from 'node:path';
import type {
  CanonicalDish,
  CanonicalIntent,
  CanonicalRestaurant,
  DatasetBundle,
  DietType,
} from './types';

export type SeedSource = 'real' | 'synthetic';

/**
 * Raw shapes matching `fixtures/synthetic/*.json` and our ASSUMED real dataset schema.
 * When the real contest files arrive in `data/`, ONLY this file should need edits.
 */
interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  address?: string;
  cuisines: string[];
  rating: number;
  prep_time_min: number;
  lat: number;
  lng: number;
  open_time_ist?: string;
  close_time_ist?: string;
  is_temporarily_closed?: boolean;
  description?: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  description?: string;
  price_inr: number;
  is_veg: boolean;
  is_jain?: boolean;
  contains_egg?: boolean;
  spice_level?: number;
  allergens?: string[] | null;
  tags?: string[];
  category?: string;
  is_available?: boolean;
}

interface RawIntent {
  id: string;
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget: number;
  };
  prompt: string;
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
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(json|csv)$/i.test(f));
}

function mapRestaurant(raw: RawRestaurant): CanonicalRestaurant {
  return {
    id: raw.id,
    name: raw.name.trim(),
    city: raw.city.trim(),
    address: raw.address?.trim() ?? `${raw.city.trim()}, India`,
    cuisines: Array.isArray(raw.cuisines) ? raw.cuisines.map((c) => c.trim()) : [],
    rating: Number(raw.rating),
    prepTimeMin: Math.round(Number(raw.prep_time_min)),
    lat: Number(raw.lat),
    lng: Number(raw.lng),
    openTimeIst: raw.open_time_ist ?? '10:00',
    closeTimeIst: raw.close_time_ist ?? '23:00',
    isTemporarilyClosed: Boolean(raw.is_temporarily_closed ?? false),
    description: raw.description ?? '',
  };
}

function mapDish(raw: RawDish): CanonicalDish {
  // Distinguish `null` / `undefined` (missing -> fail-closed) from `[]` (confirmed allergen-free).
  const allergens =
    raw.allergens === null || raw.allergens === undefined
      ? null
      : Array.isArray(raw.allergens)
        ? raw.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
        : null;

  return {
    id: raw.id,
    restaurantId: raw.restaurant_id,
    name: raw.name.trim(),
    description: raw.description ?? '',
    priceInr: Math.round(Number(raw.price_inr)),
    isVeg: Boolean(raw.is_veg),
    isJain: Boolean(raw.is_jain ?? false),
    containsEgg: Boolean(raw.contains_egg ?? false),
    spiceLevel: Math.max(0, Math.min(4, Math.round(Number(raw.spice_level ?? 1)))),
    allergens,
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => t.trim().toLowerCase()) : [],
    category: raw.category?.trim() ?? 'Mains',
    isAvailable: raw.is_available ?? true,
  };
}

function mapIntent(raw: RawIntent): CanonicalIntent {
  return {
    id: raw.id,
    profile: {
      diet: raw.profile.diet,
      allergens: raw.profile.allergens.map((a) => a.trim().toLowerCase()),
      city: raw.profile.city.trim(),
      budget: Number(raw.profile.budget),
    },
    prompt: raw.prompt,
    expect: raw.expect ?? {},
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
  const chosenIntentsPath = fs.existsSync(evalIntentsPath) ? evalIntentsPath : intentsPath;
  const rawIntents = fs.existsSync(chosenIntentsPath)
    ? readJson<RawIntent[]>(chosenIntentsPath)
    : [];

  return {
    source: resolved,
    sourceDir,
    restaurants: rawRestaurants.map(mapRestaurant),
    dishes: rawDishes.map(mapDish),
    intents: rawIntents.map(mapIntent),
  };
}
