/**
 * What: Canonical 7-allergen normalizer and synonym mapper (tree_nut singular).
 * Why: Maps variants like groundnut/cashew/paneer and expands "nuts" to BOTH peanut+tree_nut.
 * Called by: src/domain/guards.ts, src/app/api/eval/token/route.ts, src/app/api/profile/route.ts.
 */

/**
 * Canonical allergen normalization & synonym map.
 *
 * Canonical 7 allergens matching the real India AI Open Round 2 dataset:
 *   dairy, gluten, soy, peanut, tree_nut (SINGULAR), egg, shellfish.
 *
 * Special fail-closed rules:
 * - `"nuts"` / `"nut"` alone expands to BOTH `["peanut", "tree_nut"]`.
 * - Unknown allergen strings (e.g. `"mustard"`) are kept lowercased & trimmed verbatim
 *   and block any dish whose allergen list contains that exact string.
 */
export const CANONICAL_ALLERGENS = [
  'dairy',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'egg',
  'shellfish',
] as const;

const ALLERGEN_SYNONYMS: Record<string, string> = {
  // peanut
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'peanut oil': 'peanut',
  moongphali: 'peanut',
  // tree_nut (singular canonical form matching data/dishes.json)
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  kaju: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  badam: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  pista: 'tree_nut',
  hazelnut: 'tree_nut',
  hazelnuts: 'tree_nut',
  pecan: 'tree_nut',
  pecans: 'tree_nut',
  // dairy
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cream: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  dahi: 'dairy',
  // gluten
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  // soy
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  'soy sauce': 'soy',
  tofu: 'soy',
  // shellfish
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  // egg
  egg: 'egg',
  eggs: 'egg',
  // retained secondary synonyms
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  fish: 'fish',
};

/**
 * Expands a single raw allergen string into one or more canonical tokens.
 * `"nuts"` / `"nut"` fails closed by expanding to BOTH `peanut` and `tree_nut`.
 */
export function expandAllergen(raw: string): string[] {
  const cleaned = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!cleaned) return [];
  if (cleaned === 'nuts' || cleaned === 'nut') {
    return ['peanut', 'tree_nut'];
  }
  return [ALLERGEN_SYNONYMS[cleaned] ?? cleaned];
}

/**
 * Single-token helper for simple lookups; for ambiguous `"nuts"`/`"nut"` callers
 * should prefer `expandAllergen` or `normalizeAllergenList` so both tokens apply.
 */
export function normalizeAllergen(raw: string): string {
  const expanded = expandAllergen(raw);
  return expanded[0] ?? '';
}

export function normalizeAllergenList(items: string[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    for (const token of expandAllergen(item)) {
      if (token) seen.add(token);
    }
  }
  return Array.from(seen).sort();
}
