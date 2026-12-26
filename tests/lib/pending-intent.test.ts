import { describe, expect, it } from 'vitest';
import { CATALOG_CUISINES } from '@/components/home/cuisines';
import {
  CUISINE_PROMPTS, INTENT_TTL_MS, LEGACY_PROMPT_KEY, PENDING_INTENT_KEY, clearPendingIntent, intentMessage,
  parseIntent, savePendingIntent, takePendingIntent,
} from '@/lib/pending-intent';
import { nextQuery, safeNextPath } from '@/lib/safe-next';
import { intentHref } from '@/components/home/IntentLink';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}
const T = 1_800_000_000_000;

describe('home-page intent across sign-in', () => {
  it('I01/I02 every catalog cuisine survives and maps to its own fixed discovery request', () => {
    for (const c of CATALOG_CUISINES) {
      const s = memory();
      savePendingIntent({ kind: 'cuisine', cuisine: c }, T, s);
      const got = takePendingIntent(T + 60_000, s);
      expect(got).toEqual({ kind: 'cuisine', cuisine: c });
      expect(intentMessage(got!)).toBe(CUISINE_PROMPTS[c]);
    }
    expect(CUISINE_PROMPTS.Biryani).toMatch(/biryani/i);
  });

  it('I04 a plan intent opens the planner and sends no message', () => {
    const s = memory();
    savePendingIntent({ kind: 'plan' }, T, s);
    const got = takePendingIntent(T, s)!;
    expect(got).toEqual({ kind: 'plan' });
    expect(intentMessage(got)).toBeNull();
  });

  it('I08 a typed home request is kept (trimmed, length-capped)', () => {
    const s = memory();
    savePendingIntent({ kind: 'prompt', text: `  spicy veg under ₹300 ${'x'.repeat(600)}` }, T, s);
    const got = takePendingIntent(T, s)!;
    expect(got.kind).toBe('prompt');
    expect(intentMessage(got)!.startsWith('spicy veg under ₹300')).toBe(true);
    expect(intentMessage(got)!.length).toBe(500);
  });

  it('I09/I10 an intent is returned once only', () => {
    const s = memory();
    savePendingIntent({ kind: 'cuisine', cuisine: 'Chinese' }, T, s);
    expect(takePendingIntent(T, s)).not.toBeNull();
    expect(takePendingIntent(T, s)).toBeNull();
    expect(s.m.size).toBe(0);
  });

  it('I11 expired, future-dated, malformed or unknown intents are ignored', () => {
    const s = memory();
    savePendingIntent({ kind: 'cuisine', cuisine: 'Seafood' }, T, s);
    expect(takePendingIntent(T + INTENT_TTL_MS + 1, s)).toBeNull();
    s.setItem(PENDING_INTENT_KEY, JSON.stringify({ v: 1, at: T + 3_600_000, intent: { kind: 'plan' } }));
    expect(takePendingIntent(T, s)).toBeNull();
    for (const bad of ['{nope', JSON.stringify({ v: 1, at: T, intent: { kind: 'cuisine', cuisine: 'Pizza' } }),
      JSON.stringify({ v: 1, at: T, intent: { kind: 'place_order' } }), JSON.stringify({ v: 2, at: T, intent: { kind: 'plan' } })]) {
      s.setItem(PENDING_INTENT_KEY, bad);
      expect(takePendingIntent(T, s)).toBeNull();
    }
    expect(parseIntent({ kind: 'prompt', text: '   ' })).toBeNull();
    // a cuisine that is not one of the catalog's eight is never stored
    savePendingIntent({ kind: 'cuisine', cuisine: 'Pizza' } as never, T, s);
    expect(s.getItem(PENDING_INTENT_KEY)).toBeNull();
  });

  it('I12 a newer choice replaces an abandoned one (and the old free-text key)', () => {
    const s = memory();
    s.setItem(LEGACY_PROMPT_KEY, 'old request');
    savePendingIntent({ kind: 'cuisine', cuisine: 'Desserts' }, T, s);
    savePendingIntent({ kind: 'cuisine', cuisine: 'Biryani' }, T + 1000, s);
    expect(takePendingIntent(T + 2000, s)).toEqual({ kind: 'cuisine', cuisine: 'Biryani' });
    expect(s.getItem(LEGACY_PROMPT_KEY)).toBeNull();
  });

  it('I16 unavailable or throwing storage never throws', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(() => savePendingIntent({ kind: 'plan' }, T, broken)).not.toThrow();
    expect(takePendingIntent(T, broken)).toBeNull();
    expect(() => clearPendingIntent(broken)).not.toThrow();
    expect(takePendingIntent(T, null)).toBeNull();
  });

  it('I17 log out clears any waiting intent', () => {
    const s = memory();
    savePendingIntent({ kind: 'cuisine', cuisine: 'Healthy' }, T, s);
    clearPendingIntent(s);
    expect(takePendingIntent(T, s)).toBeNull();
  });

  it('I05 signed-in links go straight to chat with a validated id; no free text in the URL', () => {
    expect(intentHref({ kind: 'cuisine', cuisine: 'Street Food' })).toBe('/chat?cuisine=Street%20Food');
    expect(intentHref({ kind: 'plan' })).toBe('/chat?plan=1');
  });

  it('I03 switching between sign up and log in keeps only a safe destination', () => {
    expect(nextQuery('?next=/chat')).toBe('?next=%2Fchat');
    expect(safeNextPath(`?next=${decodeURIComponent(nextQuery('?next=/chat').slice(6))}`)).toBe('/chat');
    expect(nextQuery('?next=https://evil.example')).toBe('');
    expect(nextQuery('?next=//evil.example')).toBe('');
    expect(nextQuery('')).toBe('');
  });
});
