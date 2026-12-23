/**
 * What: Server-controlled release switches for the 23 Dec features.
 * Why: Each new UI/route can be turned off without a code change. Defaults keep verified
 *      features on; set the variable to "0" or "false" to disable. No new variable is
 *      REQUIRED for an existing installation. Safety checks never depend on these flags:
 *      constraints attached to an existing cart are enforced whatever the display flags say.
 * Called by: src/app/api/flags/route.ts and the feature routes.
 */

export type FeatureFlag = 'cartSync' | 'whyThis' | 'assistantSaw' | 'planner' | 'groups';

const ENV: Record<FeatureFlag, string> = {
  cartSync: 'FEATURE_CART_SYNC',
  whyThis: 'FEATURE_WHY_THIS',
  assistantSaw: 'FEATURE_ASSISTANT_SAW',
  planner: 'FEATURE_PLANNER',
  groups: 'FEATURE_GROUPS',
};

export function isEnabled(flag: FeatureFlag): boolean {
  const raw = process.env[ENV[flag]]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return true;
  return !['0', 'false', 'off', 'no'].includes(raw);
}

export function allFlags(): Record<FeatureFlag, boolean> {
  return Object.fromEntries((Object.keys(ENV) as FeatureFlag[]).map((f) => [f, isEnabled(f)])) as Record<FeatureFlag, boolean>;
}
