/**
 * What: Builds the "Why this?" evidence and the "What the assistant saw" view for a preview.
 * Why: Judges and users should see facts, not model prose. Every field comes from the catalog
 *      (get_menu run against the user's profile), the server preview, or this turn's tool trace.
 *      Nothing here is ever sent to a model, and restaurant-written text is never included.
 * Called by: src/app/api/chat/route.ts; tests/agent/evidence.test.ts.
 */
import type { MenuResponse } from '@/domain/menu';
import type { PreviewOrderResponse } from '@/domain/preview';
import { observationForModel } from './system-prompt';
import type { ToolTraceEntry } from './types';

export type CheckStatus = 'pass' | 'fail' | 'unknown' | 'not_applicable';

export interface EvidenceCheck {
  id: 'diet' | 'allergens' | 'available' | 'open' | 'profile_budget' | 'spend_cap' | 'high_value';
  label: string;
  status: CheckStatus;
  detail: string;
  source: 'catalog' | 'preview' | 'session';
}

export interface PreviewEvidence {
  version: 1;
  restaurant: { id: string; name: string; rating: number | null; eta_minutes: number; is_open: boolean | null };
  items: Array<{
    dish_id: string; name: string; quantity: number; unit_price_inr: number;
    veg_type: string | null; spice_level: number | null; rating: number | null;
    dish_allergens: string[] | null; allowed_for_you: boolean | null; blocked_reasons: string[];
  }>;
  checks: EvidenceCheck[];
  /** How this restaurant was found, only when a search ran in this turn. */
  search: null | {
    step: number; filters: Record<string, unknown>; total_results: number | null;
    position: number | null; returned: number; compliant_dishes_count: number | null; distance_km: number | null;
  };
  menu_context: null | {
    allowed_dishes: number; blocked_dishes: number;
    cheaper_allowed: Array<{ dish_id: string; name: string; price_inr: number }>;
  };
  sources: string[];
}

export interface AssistantSawStep {
  step: number;
  tool: string;
  ok: boolean;
  /** Exactly the text a live model receives for this result (observationForModel). */
  model_input: string;
  description_policy: string | null;
  content_flags: Array<{ id: string; flags: string[] }>;
}

/** Restaurant ids that appear in this turn's tool results (search rows and menus). */
export function restaurantIdsInTraces(traces: ToolTraceEntry[]): string[] {
  const ids = new Set<string>();
  for (const t of traces) {
    const d = (t.result ?? {}) as { restaurant?: { id?: string }; restaurants?: Array<{ id?: string }>; restaurant_id?: string };
    if (d.restaurant?.id) ids.add(d.restaurant.id);
    for (const r of d.restaurants ?? []) if (r.id) ids.add(r.id);
    if (typeof d.restaurant_id === 'string') ids.add(d.restaurant_id);
  }
  return Array.from(ids);
}

const SEARCH_FILTER_KEYS = ['city', 'query', 'cuisine', 'veg_only', 'max_price', 'min_rating', 'max_eta_minutes', 'spice'];
const MAX_MODEL_INPUT_CHARS = 3000;

export function buildPreviewEvidence(input: {
  preview: PreviewOrderResponse;
  menu: MenuResponse | null;
  traces: ToolTraceEntry[];
  profile: { diet: string; allergenCount: number; defaultBudget: number };
  spendCapInr: number | null | undefined;
}): PreviewEvidence {
  const { preview, menu, traces, profile } = input;
  const byId = new Map((menu?.dishes ?? []).map((d) => [d.id, d]));
  const sources = ['preview_order'];
  if (menu) sources.push(`catalog: menu for ${menu.restaurant.id} checked against your profile`);

  const items = preview.items.map((i) => {
    const d = byId.get(i.dish_id);
    return {
      dish_id: i.dish_id, name: i.dish_name, quantity: i.quantity, unit_price_inr: i.unit_price_inr,
      veg_type: d?.veg_type ?? null, spice_level: d?.spice_level ?? null, rating: d?.rating ?? null,
      dish_allergens: d ? d.allergens : null, allowed_for_you: d ? d.allowed_for_you : null,
      blocked_reasons: d?.blocked_reasons ?? [],
    };
  });

  const receipt = preview.safety_receipt;
  const allKnown = items.every((i) => i.allowed_for_you !== null);
  const missingAllergenData = items.some((i) => i.dish_allergens === null);
  const checks: EvidenceCheck[] = [
    {
      id: 'diet', label: 'Diet', source: 'preview',
      status: receipt.all_items_diet_ok ? 'pass' : 'fail',
      detail: `Your diet: ${profile.diet}. ${items.map((i) => `${i.name}: ${i.veg_type ?? 'type unknown'}`).join('; ')}.`,
    },
    {
      id: 'allergens', label: 'Allergens', source: 'preview',
      status: !receipt.all_items_allergen_ok ? 'fail' : missingAllergenData ? 'unknown' : 'pass',
      detail: (profile.allergenCount === 0
        ? 'You have no saved allergen exclusions. '
        : `Checked against your ${profile.allergenCount} saved exclusion${profile.allergenCount === 1 ? '' : 's'}. `)
        + items.map((i) => `${i.name} lists ${i.dish_allergens === null ? 'no allergen data' : i.dish_allergens.length ? i.dish_allergens.join(', ') : 'none'}`).join('; ') + '.',
    },
    {
      id: 'available', label: 'In stock', source: 'catalog',
      status: !menu ? 'unknown' : items.every((i) => byId.get(i.dish_id)?.is_available) ? 'pass' : 'fail',
      detail: !menu ? 'Menu could not be re-read.' : 'Every item is marked available in the catalog.',
    },
    {
      id: 'open', label: 'Restaurant open', source: 'catalog',
      status: menu ? (menu.restaurant.is_open ? 'pass' : 'fail') : 'unknown',
      detail: menu ? `Hours ${menu.restaurant.open_hours}; ETA about ${preview.eta_minutes} min.` : 'Opening hours not re-read.',
    },
    {
      id: 'profile_budget', label: 'Profile budget', source: 'preview',
      status: receipt.within_profile_budget ? 'pass' : 'fail',
      detail: `Total ₹${preview.total_inr} vs your ₹${receipt.profile_budget_inr} default budget.`
        + (receipt.within_profile_budget ? '' : ' Over budget is a warning; you can still choose to order.'),
    },
    {
      id: 'spend_cap', label: 'Limit you stated', source: 'session',
      status: typeof input.spendCapInr === 'number' ? (preview.total_inr <= input.spendCapInr ? 'pass' : 'fail') : 'not_applicable',
      detail: typeof input.spendCapInr === 'number'
        ? `Total ₹${preview.total_inr} vs your ₹${input.spendCapInr} limit (inclusive). The server enforces it at checkout.`
        : 'You did not state a limit in this conversation.',
    },
    {
      id: 'high_value', label: 'High-value check', source: 'preview',
      status: receipt.requires_high_value_ack ? 'fail' : 'pass',
      detail: receipt.requires_high_value_ack
        ? 'Over ₹2,000: a second, explicit confirmation of the amount is required.'
        : 'At or under ₹2,000: one confirmation is enough.',
    },
  ];
  if (!allKnown) sources.push('some items not found in the re-read menu');

  // How it was found: the latest successful search in THIS turn that returned this restaurant.
  let search: PreviewEvidence['search'] = null;
  for (const t of [...traces].reverse()) {
    if (t.tool !== 'search_restaurants' || t.isError) continue;
    const r = t.result as { total_results?: number; restaurants?: Array<{ id: string; compliant_dishes_count?: number; distance_km?: number }> } | undefined;
    const list = r?.restaurants ?? [];
    const idx = list.findIndex((x) => x.id === preview.restaurant_id);
    if (idx < 0) continue;
    search = {
      step: t.step,
      filters: Object.fromEntries(Object.entries(t.args).filter(([k]) => SEARCH_FILTER_KEYS.includes(k))),
      total_results: r?.total_results ?? null,
      position: idx + 1,
      returned: list.length,
      compliant_dishes_count: list[idx].compliant_dishes_count ?? null,
      distance_km: list[idx].distance_km ?? null,
    };
    sources.push(`search_restaurants (step ${t.step})`);
    break;
  }

  let menuContext: PreviewEvidence['menu_context'] = null;
  if (menu) {
    const allowed = menu.dishes.filter((d) => d.allowed_for_you && d.is_available);
    const inCart = new Set(items.map((i) => i.dish_id));
    const maxUnit = Math.max(...items.map((i) => i.unit_price_inr));
    menuContext = {
      allowed_dishes: allowed.length,
      blocked_dishes: menu.dishes.filter((d) => !d.allowed_for_you).length,
      cheaper_allowed: items.length === 1
        ? allowed.filter((d) => !inCart.has(d.id) && d.price_inr < maxUnit)
          .sort((a, b) => a.price_inr - b.price_inr || a.id.localeCompare(b.id)).slice(0, 3)
          .map((d) => ({ dish_id: d.id, name: d.name, price_inr: d.price_inr }))
        : [],
    };
  }

  return {
    version: 1,
    restaurant: {
      id: preview.restaurant_id, name: preview.restaurant_name,
      rating: menu?.restaurant.rating ?? null, eta_minutes: preview.eta_minutes, is_open: menu?.restaurant.is_open ?? null,
    },
    items, checks, search, menu_context: menuContext, sources,
  };
}

/** Per tool call this turn: the exact text a live model is given, plus description handling. */
export function buildAssistantView(traces: ToolTraceEntry[]): AssistantSawStep[] {
  return traces.map((t) => {
    const text = observationForModel(t.tool, t.isError, t.result);
    const d = (t.result ?? {}) as {
      description_policy?: string;
      restaurant?: { id: string; content_flags?: string[] };
      restaurants?: Array<{ id: string; content_flags?: string[] }>;
      dishes?: Array<{ id: string; content_flags?: string[] }>;
    };
    const flagged = [
      ...(d.restaurant ? [d.restaurant] : []), ...(d.restaurants ?? []), ...(d.dishes ?? []),
    ].filter((x) => (x.content_flags?.length ?? 0) > 0).map((x) => ({ id: x.id, flags: x.content_flags! }));
    return {
      step: t.step,
      tool: t.tool,
      ok: !t.isError,
      model_input: text.length > MAX_MODEL_INPUT_CHARS ? `${text.slice(0, MAX_MODEL_INPUT_CHARS)} …(display truncated)` : text,
      description_policy: d.description_policy ?? null,
      content_flags: flagged,
    };
  });
}
