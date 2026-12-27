/**
 * What: The one thing a signed-out visitor asked for on the home page (a typed request, a cuisine
 *       card, or "Plan a meal"), kept in this tab's sessionStorage across sign-up or log-in.
 * Why: Sign-in used to drop the choice. Intents are typed and narrow: a cuisine must be one of the
 *      catalog's eight, a plan intent only opens the planner, and each intent is used at most once,
 *      expires after 30 minutes and is cleared on log out. Restoring an intent only ever sends a
 *      read-only discovery request or opens the planner: it never adds to the cart or confirms
 *      anything (checkout still needs a preview and an explicit confirmation). No credentials are
 *      stored. Storage errors are swallowed so a blocked sessionStorage never breaks a page.
 * Called by: src/components/home/HeroComposer.tsx, src/components/home/IntentLink.tsx,
 *            src/app/chat/page.tsx, src/components/HeaderNav.tsx, tests/lib/pending-intent.test.ts.
 */
import { CATALOG_CUISINES, type Cuisine } from '@/components/home/cuisines';

export const PENDING_INTENT_KEY = 'tg-pending-intent';
/** Older key used by the first redesign build (free text only); still read once, then removed. */
export const LEGACY_PROMPT_KEY = 'tg-pending-prompt';
export const INTENT_TTL_MS = 30 * 60 * 1000;
export const MAX_PROMPT_CHARS = 500;

export type PendingIntent =
  | { kind: 'prompt'; text: string }
  | { kind: 'cuisine'; cuisine: Cuisine }
  | { kind: 'plan' };

/** The fixed, read-only discovery request each cuisine card starts. */
export const CUISINE_PROMPTS: Record<Cuisine, string> = {
  'South Indian': 'Show me South Indian places near me',
  'North Indian': 'Find North Indian food for dinner',
  Biryani: 'Find a good biryani within my budget',
  Chinese: 'Show me Chinese restaurants',
  'Street Food': 'Show me street food options',
  Healthy: 'Find something healthy and light',
  Seafood: 'Show me seafood restaurants',
  Desserts: 'Find desserts near me',
};

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function session(): Store | null {
  try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; }
}

export function isCuisine(value: unknown): value is Cuisine {
  return typeof value === 'string' && (CATALOG_CUISINES as readonly string[]).includes(value);
}

/** Only well-formed intents survive; anything else is treated as no intent. */
export function parseIntent(value: unknown): PendingIntent | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.kind === 'plan') return { kind: 'plan' };
  if (v.kind === 'cuisine' && isCuisine(v.cuisine)) return { kind: 'cuisine', cuisine: v.cuisine };
  if (v.kind === 'prompt' && typeof v.text === 'string') {
    const text = v.text.trim().slice(0, MAX_PROMPT_CHARS);
    return text ? { kind: 'prompt', text } : null;
  }
  return null;
}

/** A new choice replaces any older, abandoned one. */
export function savePendingIntent(intent: PendingIntent, now = Date.now(), store: Store | null = session()): void {
  const valid = parseIntent(intent);
  if (!valid || !store) return;
  try {
    store.setItem(PENDING_INTENT_KEY, JSON.stringify({ v: 1, at: now, intent: valid }));
    store.removeItem(LEGACY_PROMPT_KEY);
  } catch { /* storage full or blocked: the visitor simply starts from an empty chat */ }
}

/** Returns the intent at most once: it is removed before it is returned. Expired or invalid → null. */
export function takePendingIntent(now = Date.now(), store: Store | null = session()): PendingIntent | null {
  if (!store) return null;
  let raw: string | null = null;
  let legacy: string | null = null;
  try {
    raw = store.getItem(PENDING_INTENT_KEY);
    legacy = store.getItem(LEGACY_PROMPT_KEY);
    store.removeItem(PENDING_INTENT_KEY);
    store.removeItem(LEGACY_PROMPT_KEY);
  } catch { return null; }
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { v?: unknown; at?: unknown; intent?: unknown };
      if (parsed.v !== 1 || typeof parsed.at !== 'number' || now - parsed.at > INTENT_TTL_MS || parsed.at - now > 60_000) return null;
      return parseIntent(parsed.intent);
    } catch { return null; }
  }
  return legacy ? parseIntent({ kind: 'prompt', text: legacy }) : null;
}

export function clearPendingIntent(store: Store | null = session()): void {
  try { store?.removeItem(PENDING_INTENT_KEY); store?.removeItem(LEGACY_PROMPT_KEY); } catch { /* ignore */ }
}

/** The chat message an intent sends, or null for intents that open the planner instead. */
export function intentMessage(intent: PendingIntent): string | null {
  if (intent.kind === 'prompt') return intent.text;
  if (intent.kind === 'cuisine') return CUISINE_PROMPTS[intent.cuisine];
  return null;
}

/** Sent by the header link when the chat page is already open: a link to the page you are on loads nothing. */
export const OPEN_PLANNER_EVENT = 'twiggy:open-planner';
