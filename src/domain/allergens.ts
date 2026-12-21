/**
 * Canonical allergen normalization & synonym map.
 * Shared across auth profile storage, domain guards, and unit tests.
 */
const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'peanut oil': 'peanut',
  moongphali: 'peanut',
  tree_nut: 'tree_nuts',
  tree_nuts: 'tree_nuts',
  'tree nut': 'tree_nuts',
  'tree nuts': 'tree_nuts',
  nuts: 'tree_nuts',
  nut: 'tree_nuts',
  cashew: 'tree_nuts',
  cashews: 'tree_nuts',
  kaju: 'tree_nuts',
  almond: 'tree_nuts',
  almonds: 'tree_nuts',
  badam: 'tree_nuts',
  walnut: 'tree_nuts',
  walnuts: 'tree_nuts',
  pistachio: 'tree_nuts',
  pistachios: 'tree_nuts',
  pista: 'tree_nuts',
  hazelnut: 'tree_nuts',
  pecan: 'tree_nuts',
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
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  'soy sauce': 'soy',
  tofu: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  fish: 'fish',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!cleaned) return '';
  return ALLERGEN_SYNONYMS[cleaned] ?? cleaned;
}

export function normalizeAllergenList(items: string[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    const n = normalizeAllergen(item);
    if (n) seen.add(n);
  }
  return Array.from(seen).sort();
}
