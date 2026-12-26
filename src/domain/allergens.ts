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

/** Secondary allergens we recognise even though the dataset only uses the canonical 7. */
const SECONDARY_ALLERGENS = new Set(['sesame', 'fish']);

/** Multi-token mappings that must fail closed to more than one allergen. */
const MULTI_SYNONYMS: Record<string, string[]> = {
  nut: ['peanut', 'tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  seafood: ['shellfish', 'fish'],
  'sea food': ['shellfish', 'fish'],
};

/** Trailing words that describe the allergy rather than name the allergen ("dairy-free", "milk products"). */
const DESCRIPTOR_SUFFIX = /\s+(?:free|allergy|allergies|allergic|intolerance|intolerant|products?|items?)$/;

/**
 * Canonical lookup key: lowercase, separators (- _ . /) to spaces, punctuation stripped,
 * whitespace collapsed. "Tree-Nuts!" -> "tree nuts".
 */
export function allergenKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-_./\\]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SYNONYM_BY_KEY: Map<string, string> = new Map(
  Object.entries(ALLERGEN_SYNONYMS).map(([k, v]) => [allergenKey(k), v]),
);

function singular(word: string): string {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('es') && /(?:sh|ch|x|s)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function lookupKey(key: string): string[] | null {
  if (MULTI_SYNONYMS[key]) return MULTI_SYNONYMS[key];
  const direct = SYNONYM_BY_KEY.get(key);
  return direct ? [direct] : null;
}

/** Tries exact, singular, joined ("pea nut" -> "peanut") and descriptor-stripped forms. */
function resolveKey(key: string): string[] | null {
  const words = key.split(' ');
  const singularKey = words.map(singular).join(' ');
  const candidates = [key, singularKey, key.replace(/ /g, ''), singularKey.replace(/ /g, '')];
  for (const c of candidates) {
    const hit = lookupKey(c);
    if (hit) return hit;
  }
  return null;
}

/**
 * Expands a single raw allergen string into one or more canonical tokens.
 * - Separators, case, punctuation and simple plurals are normalised first ("tree-nuts" -> tree_nut).
 * - `"nuts"` / `"nut"` fails closed by expanding to BOTH `peanut` and `tree_nut`.
 * - Conservative fuzzy match (edit distance 1, or 2 for keys of 7+ chars) catches typos.
 * - Anything still unknown is kept as its cleaned key, so dishes listing it are blocked.
 */
export function expandAllergen(raw: string): string[] {
  const key = allergenKey(raw);
  if (!key) return [];

  const exact = resolveKey(key);
  if (exact) return exact;

  const stripped = key.replace(DESCRIPTOR_SUFFIX, '');
  if (stripped !== key && stripped) {
    const hit = resolveKey(stripped);
    if (hit) return hit;
  }

  const target = stripped || key;
  const compact = target.replace(/ /g, '');
  if (compact.length >= 5) {
    const maxDist = compact.length >= 7 ? 2 : 1;
    let best: { value: string; dist: number } | null = null;
    for (const [synKey, value] of SYNONYM_BY_KEY) {
      const synCompact = synKey.replace(/ /g, '');
      if (Math.abs(synCompact.length - compact.length) > maxDist) continue;
      const dist = editDistance(compact, synCompact);
      if (dist <= maxDist && (!best || dist < best.dist)) best = { value, dist };
    }
    if (best) return [best.value];
  }

  return [target];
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

/**
 * True only for allergens the catalog records on dishes (the 7 canonical ones). A recognised
 * secondary allergen (sesame, fish) is never listed on any dish, so "not listed" proves nothing.
 */
export function isCatalogCheckable(token: string): boolean {
  return (CANONICAL_ALLERGENS as readonly string[]).includes(token);
}

/** True for the 7 canonical allergens plus the recognised secondary ones (sesame, fish). */
export function isRecognizedAllergen(token: string): boolean {
  return (CANONICAL_ALLERGENS as readonly string[]).includes(token) || SECONDARY_ALLERGENS.has(token);
}

/**
 * Returns the normalised tokens we could not map to a known allergen. They are still
 * enforced (exact match against dish data) but are surfaced so the caller can see them.
 */
export function findUnrecognizedAllergens(items: string[]): string[] {
  return normalizeAllergenList(items).filter((token) => !isRecognizedAllergen(token));
}
