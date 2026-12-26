/**
 * What: The eight cuisines in the contest catalog (checked against data/restaurants.json by
 *       tests/ui/frontend-data.test.ts). Plain data, safe for server and client code.
 * Called by: CuisineArt.tsx, src/lib/pending-intent.ts, src/app/page.tsx.
 */
export const CATALOG_CUISINES = ['South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Desserts'] as const;
export type Cuisine = (typeof CATALOG_CUISINES)[number];
