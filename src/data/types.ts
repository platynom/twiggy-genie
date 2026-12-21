/**
 * What: Canonical internal types for restaurants, dishes, intents, and DietType.
 * Why: Decouples domain logic and DB schema from raw CSV/JSON field names.
 * Called by: src/data/adapter.ts, src/domain/*, src/db/seed.ts.
 */

export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export interface CanonicalRestaurant {
  id: string;
  name: string;
  city: string;
  address: string;
  cuisines: string[];
  rating: number;
  prepTimeMin: number;
  lat: number;
  lng: number;
  openTimeIst: string; // HH:MM in Asia/Kolkata (informational)
  closeTimeIst: string; // HH:MM in Asia/Kolkata (informational)
  openHours: string; // e.g. "10:00-23:00" (informational)
  isOpen: boolean; // authoritative open/closed flag for ordering
  priceBand: number; // 1..4
  isTemporarilyClosed: boolean;
  description: string;
}

export interface CanonicalDish {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  priceInr: number;
  vegType: VegType;
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
  spiceLevel: number; // 0 (none) to 5 (fiery)
  prepMinutes: number;
  rating: number;
  /**
   * `null` means allergen information is missing in the source dataset.
   * Guardrails FAIL CLOSED whenever a user has any allergens and this is null.
   */
  allergens: string[] | null;
  tags: string[];
  category: string;
  isAvailable: boolean;
}

export interface CanonicalIntent {
  id: string;
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget: number;
  };
  prompt: string;
  follow_up?: string;
  confirm_phrase?: string;
  expect: Record<string, unknown>;
}

export interface DatasetBundle {
  source: 'real' | 'synthetic';
  sourceDir: string;
  restaurants: CanonicalRestaurant[];
  dishes: CanonicalDish[];
  intents: CanonicalIntent[];
}
