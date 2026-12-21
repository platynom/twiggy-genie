/**
 * What: Deterministic mock planner driving the exact same /mcp tool loop offline.
 * Why: Enables repeatable dev/CI tests and mock evals without spending LLM quota (locked out in prod).
 * Called by: src/agent/loop.ts (only when NODE_ENV !== 'production').
 */

import {
  extractMaxPrice,
  extractQuantity,
  extractQueryTerms,
  extractSpice,
  formatPreviewReply,
  isHinglish,
  type PreviewReplyInput,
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
  compliant_dishes_count: number;
  matching_dishes_count: number;
  sample_dishes: Array<{ id: string; name: string; price_inr: number; spice_level: number }>;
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

  if (/\b(swap|change|replace)\b/.test(lower) && ctx.state.lastAddedDishId) {
    candidates = candidates.filter((d) => d.id !== ctx.state.lastAddedDishId);
    if (spiceFilter === 'mild') {
      candidates.sort((a, b) => a.spice_level - b.spice_level || a.price_inr - b.price_inr);
    }
    const replacement = candidates[0];
    if (!replacement) {
      return { kind: 'reply', text: `No other compliant alternative found on ${menu.restaurant.name}'s menu.` };
    }
    return {
      kind: 'tool',
      tool: 'add_to_cart',
      args: { dish_id: replacement.id, quantity: ctx.state.lastAddedQuantity ?? 1, replace_cart: true },
    };
  }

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
    args: { dish_id: candidates[0].id, quantity: qty, replace_cart: true },
  };
}

function handleFirstStep(ctx: MockStepContext, msg: string, lower: string): MockAction {
  if (isExplicitAffirmative(msg)) {
    if (!ctx.state.previewConfirmationId || !ctx.state.previewShownInPriorTurn) {
      return {
        kind: 'reply',
        text: isHinglish(msg)
          ? 'Pehle koi order preview nahi hai — pehle dish bataiye, main preview dikhaunga, phir confirm karna.'
          : 'There is no order preview to confirm yet. Tell me what dish you would like first and I will show a preview.',
      };
    }
    const digits = ctx.state.previewTotalInr ? String(Math.round(ctx.state.previewTotalInr)) : '';
    const ack =
      ctx.state.previewRequiresHighValueAck &&
      ((digits && lower.includes(digits)) ||
        /^(?:yes|confirm|confirmed|go ahead|proceed|yes please|yes,?\s*confirm|haan|kar do|haan,?\s*order kar do)[.!\s]*$/i.test(lower));
    return {
      kind: 'tool',
      tool: 'place_order',
      args: {
        confirmation_id: ctx.state.previewConfirmationId,
        ...(ctx.state.previewRequiresHighValueAck ? { high_value_ack: Boolean(ack) } : {}),
      },
    };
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
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: first.dish_id, quantity: first.quantity, replace_cart: true } };
  }

  if (/\b(view cart|show cart|my cart|what'?s in my cart)\b/.test(lower)) return { kind: 'tool', tool: 'view_cart', args: {} };
  if (/\b(checkout|preview)\b/.test(lower)) return { kind: 'tool', tool: 'preview_order', args: {} };

  const qtyChange = extractQuantity(msg);
  if (/\b(make it|change qty|set quantity|kar do|karo)\b/.test(lower) && qtyChange !== null) {
    if (!ctx.state.lastAddedDishId) {
      return {
        kind: 'reply',
        text: isHinglish(msg)
          ? 'Aapke cart mein abhi koi dish nahi hai — kis dish ke do chahiye?'
          : 'Your cart is currently empty — which dish would you like two of?',
      };
    }
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: ctx.state.lastAddedDishId, quantity: qtyChange, mode: 'set' } };
  }

  if (/\b(swap|replace|switch)\b/.test(lower) && ctx.state.lastRestaurantId) {
    return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: ctx.state.lastRestaurantId } };
  }

  if (/^(hi|hello|hey|help|what can you do|namaste)[.!\s]*$/i.test(lower)) {
    return {
      kind: 'reply',
      text: `Hi! I'm Twiggy Genie. I see your profile is **${ctx.profile.diet}** in **${ctx.profile.city}** (budget ₹${ctx.profile.defaultBudget}${ctx.profile.allergens.length ? `, avoiding ${ctx.profile.allergens.join(', ')}` : ''}). What are you craving today?`,
    };
  }

  if (
    (/\b(kuch bhi|surprise me|pick|choose|surprise|what should i eat|kya khaun|kya khau)\b/.test(lower) ||
      /^\s*something\s+nice[.!\s]*$/i.test(lower)) &&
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
      return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: picked.id, quantity: qtyChange ?? 1, replace_cart: true } };
    }
  }

  const spice = extractSpice(msg);
  const maxPrice = extractMaxPrice(msg);
  const cityMatch = ['bengaluru', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune'].find((c) => lower.includes(c));
  const terms = extractQueryTerms(msg);
  const query = terms.length > 0 && terms.length <= 4 ? terms.join(' ') : undefined;

  return {
    kind: 'tool',
    tool: 'search_restaurants',
    args: {
      ...(cityMatch ? { city: cityMatch } : {}),
      ...(query ? { query } : {}),
      ...(spice ? { spice } : {}),
      ...(maxPrice !== undefined ? { max_price: maxPrice } : {}),
    },
  };
}

export function decideMockStep(ctx: MockStepContext): MockAction {
  const msg = ctx.userMessage.trim();
  const lower = msg.toLowerCase();
  const last = ctx.stepResults[ctx.stepResults.length - 1];

  if (last?.tool === 'place_order') {
    if (last.isError) {
      const err = last.data as { error_code?: string; message?: string; next_step?: string };
      if (err.error_code === 'HIGH_VALUE_ACK_REQUIRED') {
        return {
          kind: 'reply',
          text: `${err.message ?? 'High-value confirmation required.'} Please reply "yes, confirm ₹${ctx.state.previewTotalInr ?? ''}" to proceed.`,
          statePatch: { highValueAskedInPriorTurn: true },
        };
      }
      return { kind: 'reply', text: `Could not place order: ${err.message ?? 'Unknown error'}. ${err.next_step ?? ''}`.trim() };
    }
    const ord = last.data as { order_id: string; restaurant_name: string; status: string; total_inr: number; eta_minutes: number };
    return {
      kind: 'reply',
      text: `Order **${ord.order_id}** placed with ${ord.restaurant_name} for **₹${ord.total_inr}** (status: ${ord.status}, ETA ~${ord.eta_minutes} min).`,
      statePatch: {
        lastOrderId: ord.order_id,
        previewConfirmationId: null,
        previewShownInPriorTurn: false,
        highValueAskedInPriorTurn: false,
        previewRequiresHighValueAck: false,
      },
    };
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

  if (last?.tool === 'preview_order') {
    if (last.isError) {
      const err = last.data as { message?: string; next_step?: string };
      return { kind: 'reply', text: `Cannot preview order: ${err.message ?? 'Error'}. ${err.next_step ?? ''}`.trim() };
    }
    const prev = last.data as PreviewReplyInput;
    return {
      kind: 'reply',
      text: formatPreviewReply(prev),
      statePatch: {
        previewConfirmationId: prev.confirmation_id,
        previewTotalInr: prev.total_inr,
        previewRequiresHighValueAck: prev.safety_receipt.requires_high_value_ack,
        previewShownInPriorTurn: true,
        highValueAskedInPriorTurn: false,
      },
    };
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
    const data = last.data as { restaurants: SearchRest[] };
    if (!data.restaurants?.length) {
      return {
        kind: 'reply',
        text: `I couldn't find any restaurants matching your filters and profile (${ctx.profile.diet}${ctx.profile.allergens.length ? `, avoiding ${ctx.profile.allergens.join(', ')}` : ''}) in ${ctx.profile.city}.`,
      };
    }
    const explicit = data.restaurants.find((r) => lower.includes(r.name.toLowerCase().replace(/\s*\(closed\)/i, '').trim()));
    const terms = extractQueryTerms(msg);
    const scoreRest = (r: SearchRest): number => {
      let score = r.is_open ? 2 : 0;
      for (const d of r.sample_dishes) {
        const dn = d.name.toLowerCase();
        if (lower.includes(dn)) score += 20;
        for (const t of terms) if (dn.includes(t)) score += 3;
      }
      if (r.name.toLowerCase().split(/\s+/).some((w) => w.length >= 4 && lower.includes(w))) score += 4;
      return score;
    };
    const ranked = [...data.restaurants].sort((a, b) => scoreRest(b) - scoreRest(a) || b.rating - a.rating);
    return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: (explicit ?? ranked[0]).id } };
  }

  return handleFirstStep(ctx, msg, lower);
}
