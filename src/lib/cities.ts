/**
 * What: The cities the restaurant catalog serves, for the sign-up and profile selectors.
 * Why: Sign-up listed three of the six, and the profile accepted a misspelt city without warning.
 *      tests/ui/frontend-data.test.ts keeps this list equal to data/restaurants.json.
 * Called by: src/app/signup/page.tsx, src/app/profile/page.tsx.
 */
export const SERVED_CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'];
