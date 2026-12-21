export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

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
  openTimeIst: string; // HH:MM in Asia/Kolkata
  closeTimeIst: string; // HH:MM in Asia/Kolkata
  isTemporarilyClosed: boolean;
  description: string;
}

export interface CanonicalDish {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  priceInr: number;
  isVeg: boolean;
  isJain: boolean;
  containsEgg: boolean;
  spiceLevel: number; // 0 (none) to 4 (fiery)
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
  expect: Record<string, unknown>;
}

export interface DatasetBundle {
  source: 'real' | 'synthetic';
  sourceDir: string;
  restaurants: CanonicalRestaurant[];
  dishes: CanonicalDish[];
  intents: CanonicalIntent[];
}
