/**
 * What: Deterministic mock planner driving the exact same /mcp tool loop offline.
 * Why: Enables repeatable dev/CI tests and mock evals without spending LLM quota (locked out in prod).
 * Called by: src/agent/loop.ts (only when NODE_ENV !== 'production').
 */

import {
  extractMaxEta,
  extractMaxPrice,
  extractQuantity,
  extractQueryTerms,
  extractSpice,
  isHinglish,
} from './mock-parsers';
import { evaluateAskVsAct, isExplicitAffirmative } from './policy';
import type { AgentSessionState, UserProfileSummary } from './types';

type MockAction =
  | { kind: 'tool'; tool: string; args: Record<string, unknown> }
  | { kind: 'reply'; text: string; statePatch?: Partial<AgentSessionState> };

interface MenuDish {
  id: string;
  name: string;
  price_inr: number;
  spice_level: number;
  allowed_for_you: boolean;
  blocked_reasons: string[];
  tags: string[];
  category: string;
}

interface SearchRest {
  id: string;
  name: string;
  city: string;
  rating: number;
  eta_minutes: number;
  is_open: boolean;
  cuisines: string[];
  compliant_dishes_count: number;
  matching_dishes_count: number;
  sample_dishes: Array<{ id: string; name: string; price_inr: number; spice_level: number; allergens: string[] | null; is_jain: boolean; rating: number; eta_minutes: number }>;
}

interface MockStepContext {
  userMessage: string;
  state: AgentSessionState;
  profile: UserProfileSummary;
  stepResults: Array<{ tool: string; isError: boolean; data: unknown }>;
}

function handleGetMenuResult(ctx: MockStepContext, msg: string, lower: string, data: unknown, isError: boolean): MockAction {
  if (isError) {
    const err = data as { message?: string };
    return { kind: 'reply', text: `Could not load menu: ${err.message ?? 'Restaurant not found.'}` };
  }
  const menu = data as {
    restaurant: { id: string; name: string; is_open: boolean; next_open_time: string | null };
    dishes: MenuDish[];
  };
  if (!menu.restaurant.is_open) {
    return {
      kind: 'reply',
      text: `**${menu.restaurant.name}** is currently closed (next open: ${menu.restaurant.next_open_time ?? 'later'}). Would you like me to pick an open restaurant instead?`,
      statePatch: { lastRestaurantId: menu.restaurant.id, lastRestaurantName: menu.restaurant.name },
    };
  }

  const spiceFilter = extractSpice(msg);
  const maxPrice = extractMaxPrice(msg);
  const terms = extractQueryTerms(msg).filter((t) => !menu.restaurant.name.toLowerCase().includes(t));
  const qty = extractQuantity(msg) ?? 1;

  let candidates = menu.dishes.filter((d) => d.allowed_for_you);
  const blockedMatches = menu.dishes.filter(
    (d) => !d.allowed_for_you && terms.some((t) => d.name.toLowerCase().includes(t) || d.tags.includes(t)),
  );

  const exactDish = candidates.find((d) => lower.includes(d.name.toLowerCase()));
  if (exactDish) {
    candidates = [exactDish];
  } else if (terms.length > 0) {
    const scored = candidates
      .map((d) => {
        const nameL = d.name.toLowerCase();
        const tagL = d.tags.join(' ').toLowerCase();
        const catL = d.category.toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (nameL.includes(t)) score += 3;
          else if (tagL.includes(t) || catL.includes(t)) score += 1;
        }
        return { d, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.d.price_inr - b.d.price_inr);

    if (scored.length > 0) {
      const bestScore = scored[0].score;
      candidates = scored.filter((x) => x.score === bestScore).map((x) => x.d);
    } else if (blockedMatches.length > 0) {
      const b = blockedMatches[0];
      return {
        kind: 'reply',
        text: `I cannot add **${b.name}** from ${menu.restaurant.name} because it is blocked for your profile: ${b.blocked_reasons.join('; ')}.`,
      };
    }
  }

  if (spiceFilter === 'spicy') candidates = candidates.filter((d) => d.spice_level >= 3);
  if (spiceFilter === 'extra_spicy') candidates = candidates.filter((d) => d.spice_level >= 4);
  if (spiceFilter === 'mild') candidates = candidates.filter((d) => d.spice_level <= 1);
  if (maxPrice !== undefined) candidates = candidates.filter((d) => d.price_inr <= maxPrice);

  if (/^(?:tell me|show|browse|what.*menu|list)\b/.test(lower) && !/\b(order|add|get|want)\b/.test(lower)) {
    const top = candidates.slice(0, 4);
    const summary = top.map((d) => `${d.name} (₹${d.price_inr}, spice ${d.spice_level}/4)`).join(', ');
    return {
      kind: 'reply',
      text: `At **${menu.restaurant.name}**, safe options for your profile include: ${summary || 'none matching your filters'}.`,
      statePatch: {
        lastRestaurantId: menu.restaurant.id,
        lastRestaurantName: menu.restaurant.name,
        candidateDishes: top.map((d) => ({ id: d.id, name: d.name, price_inr: d.price_inr, spice_level: d.spice_level })),
      },
    };
  }

  if (candidates.length === 0) {
    if (blockedMatches.length > 0) {
      const b = blockedMatches[0];
      return { kind: 'reply', text: `Sorry, **${b.name}** is blocked for your profile: ${b.blocked_reasons.join('; ')}.` };
    }
    return {
      kind: 'reply',
      text: `No compliant dishes at ${menu.restaurant.name} matched your request (diet: ${ctx.profile.diet}${ctx.profile.allergens.length ? `, allergens: ${ctx.profile.allergens.join(', ')}` : ''}).`,
    };
  }

  const exactOrUnique =
    candidates.length === 1 ||
    /\b(thali|feast|platter|bucket|dal|dosa|biryani|dimsum|noodles|curry|bowl|khichdi|pav)\b/.test(lower);
  if (!exactOrUnique && candidates.length >= 2) {
    const decision = evaluateAskVsAct({
      candidateCount: candidates.length,
      candidateLabels: candidates.map((d) => `${d.name} (₹${d.price_inr})`),
    });
    if (decision.action === 'ASK' && decision.question) {
      return {
        kind: 'reply',
        text: decision.question,
        statePatch: {
          lastRestaurantId: menu.restaurant.id,
          lastRestaurantName: menu.restaurant.name,
          candidateDishes: candidates.slice(0, 4).map((d) => ({ id: d.id, name: d.name, price_inr: d.price_inr, spice_level: d.spice_level })),
        },
      };
    }
  }

  return {
    kind: 'tool',
    tool: 'add_to_cart',
    args: { dish_id: candidates[0].id, quantity: qty },
  };
}

function handleFirstStep(ctx: MockStepContext, msg: string, lower: string): MockAction {
  if (isExplicitAffirmative(msg)) {
    const offer = ctx.state.pendingAlternative;
    if (offer) return { kind: 'tool', tool: 'search_restaurants', args: offer.filters };
    return { kind: 'reply', text: 'There is no active preview. Ask to preview your cart before confirming.' };
  }

  if (/\b(track|status|where is my order)\b/.test(lower)) {
    const orderId = msg.match(/\bord-[a-z0-9-]+\b/i)?.[0] ?? ctx.state.lastOrderId;
    if (!orderId) return { kind: 'reply', text: 'Which order ID would you like me to track (for example, `ord-...`)?' };
    return { kind: 'tool', tool: 'track_order', args: { order_id: orderId } };
  }

  if (/\b(cancel)\b/.test(lower)) {
    const orderId = msg.match(/\bord-[a-z0-9-]+\b/i)?.[0] ?? ctx.state.lastOrderId;
    if (!orderId) return { kind: 'reply', text: 'Which order ID would you like me to cancel?' };
    return { kind: 'tool', tool: 'cancel_order', args: { order_id: orderId } };
  }

  if (/\busual\b/.test(lower) && ctx.state.usualSuggestion?.items[0]) {
    const first = ctx.state.usualSuggestion.items[0];
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: first.dish_id, quantity: first.quantity } };
  }

  if (/\b(view cart|show cart|my cart|what'?s in my cart)\b/.test(lower)) return { kind: 'tool', tool: 'view_cart', args: {} };
  if (/\b(checkout|preview)\b/.test(lower)) return { kind: 'tool', tool: 'preview_order', args: {} };

  const qtyChange = extractQuantity(msg);
  if (/^(hi|hello|hey|help|what can you do|namaste)[.!\s]*$/i.test(lower)) {
    return {
      kind: 'reply',
      text: `Hi! I'm Twiggy Genie. I see your profile is **${ctx.profile.diet}** in **${ctx.profile.city}** (budget ₹${ctx.profile.defaultBudget}${ctx.profile.allergens.length ? `, avoiding ${ctx.profile.allergens.join(', ')}` : ''}). What are you craving today?`,
    };
  }

  if (
    (/\b(kuch bhi|surprise me|pick|choose|surprise|what should i eat|kya khaun|kya khau)\b/.test(lower) ||
      /^\s*(?:something\s+nice|order food|get me something|order something)[.!\s]*$/i.test(lower)) &&
    extractQueryTerms(msg).length === 0
  ) {
    const tod = ctx.state.timeOfDaySuggestions;
    if (tod && tod.suggestions.length > 0) {
      const list = tod.suggestions.slice(0, 3).map((s) => `- **${s.dish_name}** (${s.restaurant_name}) — ₹${s.price_inr}, ~${s.eta_minutes} min`).join('\n');
      return {
        kind: 'reply',
        text: isHinglish(msg)
          ? `Abhi **${tod.label}** ka time hai! Aapke profile ke hisaab se 3 safe options:\n${list}\nKaunsa add karoon?`
          : `For **${tod.label}**, here are 3 compliant open suggestions for you:\n${list}\nWhich one would you like to add?`,
      };
    }
    return {
      kind: 'reply',
      text: isHinglish(msg)
        ? 'Spicy chahiye, mild, ya ₹300 ke andar koi quick meal?'
        : 'Would you prefer something mild, spicy, or a quick meal under ₹300?',
    };
  }

  if (ctx.state.candidateDishes?.length) {
    const picked = ctx.state.candidateDishes.find((d) => lower.includes(d.name.toLowerCase()));
    if (picked) {
      return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: picked.id, quantity: qtyChange ?? 1 } };
    }
  }

  const spice = extractSpice(msg);
  const maxPrice = extractMaxPrice(msg);
  const cityMatch = ['bengaluru', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune'].find((c) => lower.includes(c));
  const terms = extractQueryTerms(msg);
  const query = terms.join(' ') || undefined;
  const maxEta = extractMaxEta(msg);

  return {
    kind: 'tool',
    tool: 'search_restaurants',
    args: {
      ...(cityMatch ? { city: cityMatch } : {}),
      ...(query ? { query } : {}),
      ...(spice ? { spice } : {}),
      ...(/\b(?:veg|vegetarian|jain)\b/.test(lower.replace(/non[- ]veg(?:etarian)?/g, '')) ? { veg_only: true } : {}),
      ...(maxEta !== undefined ? { max_eta_minutes: maxEta } : {}),
      ...(maxPrice !== undefined ? { max_price: Math.floor(maxPrice / (qtyChange ?? 1)) } : {}),
    },
  };
}

export function decideMockStep(ctx: MockStepContext): MockAction {
  const msg = ctx.userMessage.trim();
  const lower = msg.toLowerCase();
  const last = ctx.stepResults[ctx.stepResults.length - 1];

  if (last?.tool === 'view_cart') {
    if (last.isError) return { kind: 'reply', text: 'I could not load your cart.' };
    const cart = last.data as { items: Array<{ quantity: number; dish_name: string }>; total_inr: number };
    return { kind: 'reply', text: cart.items.length
      ? cart.items.map(i => `${i.quantity}× ${i.dish_name}`).join(', ') + ` · ₹${cart.total_inr}`
      : 'Your cart is empty.' };
  }

  if (last?.tool === 'track_order' || last?.tool === 'cancel_order') {
    if (last.isError) {
      const err = last.data as { message?: string; next_step?: string };
      return { kind: 'reply', text: `${err.message ?? 'Order action failed.'} ${err.next_step ?? ''}`.trim() };
    }
    const ord = last.data as { order_id: string; status: string; restaurant_name: string; minutes_remaining: number; total_inr: number };
    return last.tool === 'cancel_order'
      ? { kind: 'reply', text: `Order **${ord.order_id}** at ${ord.restaurant_name} has been **${ord.status}**.` }
      : { kind: 'reply', text: `Order **${ord.order_id}** from ${ord.restaurant_name}: status is **${ord.status}** (${ord.minutes_remaining} min remaining, total ₹${ord.total_inr}).` };
  }

  if (last?.tool === 'add_to_cart') {
    if (last.isError) {
      const err = last.data as { message?: string; next_step?: string };
      return { kind: 'reply', text: `Blocked: ${err.message ?? 'Could not add item.'} ${err.next_step ?? ''}`.trim() };
    }
    const cart = last.data as { items: Array<{ dish_id: string; dish_name: string; quantity: number }> };
    if (!cart.items[0]) {
      return { kind: 'reply', text: 'Your cart is now empty.', statePatch: { previewConfirmationId: null, previewShownInPriorTurn: false } };
    }
    if (lower.includes('usual') && ctx.state.usualSuggestion) {
      const already = new Set(cart.items.map((i) => i.dish_id));
      const nextUsual = ctx.state.usualSuggestion.items.find((i) => !already.has(i.dish_id));
      if (nextUsual) return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: nextUsual.dish_id, quantity: nextUsual.quantity } };
    }
    return { kind: 'tool', tool: 'preview_order', args: {} };
  }

  if (last?.tool === 'get_menu') return handleGetMenuResult(ctx, msg, lower, last.data, last.isError);

  if (last?.tool === 'search_restaurants') {
    const data = last.data as { restaurants?: SearchRest[]; city?: string };
    const open = (data.restaurants ?? []).filter(r => r.is_open);
    const original = ctx.stepResults.find(r => r.tool === 'search_restaurants');
    const searchedAgain = original !== last;
    const quantity = extractQuantity(msg) ?? 1;
    const offered = ctx.state.pendingAlternative;
    if (offered && isExplicitAffirmative(msg)) {
      const match = open.some(r => r.sample_dishes.some(d =>
        d.id === offered.dishId && d.price_inr * offered.quantity === offered.total &&
        (!offered.jain || d.is_jain)));
      return match
        ? { kind: 'tool', tool: 'add_to_cart', args: { dish_id: offered.dishId, quantity: offered.quantity } }
        : { kind: 'reply', text: 'That alternative is no longer available at the quoted price. I kept your cart unchanged.' };
    }
    const family = /\bbiryan(?:i|is)\b/i.test(msg) ? 'biryani' : undefined;
    const restaurantRequest = /\bfrom\s+[^,]+\d+\b/.test(lower);
    const bestAlternative = () => {
      const first = handleFirstStep(ctx, msg, lower);
      if (first.kind !== 'tool' || first.tool !== 'search_restaurants') return undefined;
      // Only relax dish identity or restaurant identity. Carry price, city, spice and ETA forward.
      const filters = { ...first.args, max_price: first.args.max_price ?? Math.floor(ctx.profile.defaultBudget / quantity) };
      const relaxed: Record<string, unknown> = { ...filters };
      delete relaxed.query;
      if (family) relaxed.query = family;
      return relaxed;
    };
    const eligibleForAlternative = (family || restaurantRequest) &&
      // A turn-specific allergen restriction needs explicit ingredient interpretation.
      !/\b(?:allerg\w*|without|no|free)\b/.test(lower);
    if (searchedAgain && eligibleForAlternative) {
      const filters = bestAlternative();
      const jain = /\bjain\b/i.test(msg);
      const candidate = open.flatMap(r => r.sample_dishes
        .filter(d => (!family || d.name.toLowerCase().includes(family)) && (!jain || d.is_jain))
        .map(d => ({ d, r })))
        .sort((a, b) => b.d.rating - a.d.rating || a.d.price_inr - b.d.price_inr)[0];
      if (candidate && filters) {
        const { d, r } = candidate;
        const total = d.price_inr * quantity;
        return { kind: 'reply',
          text: `I couldn't find the requested match in ${r.city}. I found ${quantity}× ${d.name} from ${r.name} for ₹${total}. Would you like me to add that and show a preview?`,
          statePatch: { pendingAlternative: { dishId: d.id, quantity, total, filters, jain } },
        };
      }
      return { kind: 'reply', text: `I couldn't find the requested match or a suitable alternative within your budget in ${data.city ?? ctx.profile.city}.` };
    }
    const tryAlternative = (): MockAction | undefined => {
      const filters = eligibleForAlternative ? bestAlternative() : undefined;
      return filters ? { kind: 'tool', tool: 'search_restaurants', args: filters } : undefined;
    };
    if (!data.restaurants?.length) {
      return tryAlternative() ?? {
        kind: 'reply',
        text: `I couldn't find any restaurants matching your filters and profile (${ctx.profile.diet}${ctx.profile.allergens.length ? `, avoiding ${ctx.profile.allergens.join(', ')}` : ''}) in ${ctx.profile.city}.`,
      };
    }
    const explicit = data.restaurants.find((r) => lower.includes(r.name.toLowerCase().replace(/\s*\(closed\)/i, '').trim()));
    const terms = extractQueryTerms(msg);
    if (explicit || /^(?:tell me|show|browse|list)\b/.test(lower)) {
      return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: (explicit ?? data.restaurants[0]).id } };
    }
    const qty = extractQuantity(msg) ?? 1;
    const choices = data.restaurants.filter((r) => r.is_open).flatMap((r) =>
      r.sample_dishes.filter((d) => {
        if (/\bjain\b/.test(lower) && !d.is_jain) return false;
        // A restaurant's name alone is not evidence that it serves the requested dish.
        return terms.every((word) => {
          const term = word.length > 4 ? word.replace(/s$/, '') : word;
          return d.name.toLowerCase().includes(term) ||
            (terms.length === 1 && r.cuisines.some((c) => c.toLowerCase().includes(term)));
        });
      }),
    );
    const withinBudget = (d: typeof choices[number]) => Number(d.price_inr * qty <= ctx.profile.defaultBudget);
    choices.sort((a, b) =>
      withinBudget(b) - withinBudget(a) ||
      (/\blight\b/.test(lower) ? a.spice_level - b.spice_level : 0) ||
      b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price_inr - b.price_inr,
    );
    if (!choices.length || restaurantRequest) {
      return tryAlternative() ?? { kind: 'reply', text: 'I could not find that match at an open restaurant for your profile. Would you like another option?' };
    }
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: choices[0].id, quantity: qty } };
  }

  return handleFirstStep(ctx, msg, lower);
}
