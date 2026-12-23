import { afterEach, expect, it } from 'vitest';
import { allFlags, isEnabled } from '@/lib/flags';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

it('defaults every feature on when nothing is set', () => {
  for (const k of ['FEATURE_CART_SYNC', 'FEATURE_WHY_THIS', 'FEATURE_ASSISTANT_SAW', 'FEATURE_PLANNER', 'FEATURE_GROUPS']) delete process.env[k];
  expect(Object.values(allFlags()).every(Boolean)).toBe(true);
});

it.each(['0', 'false', 'OFF', ' no '])('turns a feature off with %j', (v) => {
  process.env.FEATURE_WHY_THIS = v;
  expect(isEnabled('whyThis')).toBe(false);
  expect(isEnabled('assistantSaw')).toBe(true);
});
