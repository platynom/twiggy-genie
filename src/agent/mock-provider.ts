import { evaluateAskVsAct, isExplicitAffirmative } from './policy';
import type { AgentSessionState, UserProfileSummary } from './types';

export type MockAction =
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

const STOP_WORDS = new Set([
  'i', 'me', 'my', 'a', 'an', 'the', 'to', 'for', 'from', 'in', 'on', 'at', 'of', 'with', 'without',
  'no', 'not', 'and', 'or', 'is', 'are', 'was', 'be', 'want', 'would', 'like', 'need', 'find',
  'show', 'get', 'order', 'add', 'buy', 'give', 'tell', 'about', 'can', 'you', 'please', 'something',
  'meal', 'food', 'dinner', 'lunch', 'breakfast', 'dish', 'dishes', 'menu', 'restaurant', 'under',
  'below', 'less', 'than', 'rs', 'inr', '₹', 'budget', 'bengaluru', 'bangalore', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune',
  'spicy', 'mild', 'veg', 'vegetarian', 'jain', 'nonveg', 'egg', 'eggetarian', 'peanut', 'peanuts', 'soy', 'soya',
  'groundnut', 'nut', 'nuts', 'tree', 'dairy', 'gluten', 'sesame', 'shellfish', 'free', 'allergy',
  'allergic', 'safe', 'ok', 'yes', 'confirm', 'two', 'three', 'make', 'it', 'swap', 'replace', 'office', 'light', 'nice',
  'minutes', 'minute', 'arrives', 'arriving', 'within', 'that', 'am',
  'kuch', 'bhi', 'chahiye', 'kar', 'karo', 'karna', 'hai', 'mangwa', 'dikhao', 'haan', 'chalega', 'ek', 'do', 'teen', 'char', 'chaar', 'paanch',
]);

function isHinglish(text: string): boolean {
  return /\b(?:kuch|chahiye|kar do|karna hai|mangwa|dikhao|haan|chalega|teekha|nahi|ruko|ek|do|teen)\b/i.test(text);
}

function extractQuantity(text: string): number | null {
  const lower = text.toLowerCase();
  const wordMap: Record<string, number> = {
    one: 1, two: 2, double: 2, three: 3, four: 4, five: 5,
    ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5,
  };
  const m = lower.match(/\b(?:make it|qty|quantity|set to|order|get)\s+(\d+|one|two|double|three|four|five|ek|do|teen|char|chaar|paanch)\b/);
  if (m) {
    const val = wordMap[m[1]] ?? Number(m[1]);
    if (Number.isInteger(val) && val >= 1 && val <= 50) return val;
  }
  const hi = lower.match(/\b(\d+|ek|do|teen|char|chaar|paanch)\s+(?:kar do|karo|plate|bowl)\b/);
  if (hi) {
    const val = wordMap[hi[1]] ?? Number(hi[1]);
    if (Number.isInteger(val) && val >= 1 && val <= 50) return val;
  }
  const lead = lower.match(/\b(\d+)\s+(?:plates?|bowls?|thalis?|packs?|of)\b/);
  if (lead) return Math.min(50, Math.max(1, Number(lead[1])));
  return null;
}

function extractSpice(text: string): 'mild' | 'medium' | 'spicy' | 'extra_spicy' | undefined {
  const lower = text.toLowerCase();
  if (/extra spicy|fiery|very spicy/.test(lower)) return 'extra_spicy';
  if (/spicy|hot|teekha/.test(lower)) return 'spicy';
  if (/mild|less spicy|not spicy|medium/.test(lower)) return 'mild';
  return undefined;
}

function extractMaxPrice(text: string): number | undefined {
  const m = text.match(/(?:under|below|less than|<=|max)\s*[₹rs.]*\s*(\d+)/i);
  if (m) return Number(m[1]);
  return undefined;
}

function extractQueryTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

function formatPreviewReply(preview: {
  confirmation_id: string;
  restaurant_name: string;
  items: Array<{ dish_name: string; quantity: number; line_total_inr: number }>;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  eta_minutes: number;
  safety_receipt: {
    within_profile_budget: boolean;
    profile_budget_inr: number;
    over_2000: boolean;
    requires_high_value_ack: boolean;
    warnings: string[];
  };
}): string {
  const lines = preview.items.map(
    (i) => `- ${i.quantity}× ${i.dish_name} (₹${i.line_total_inr})`,
  );
  const parts = [
    `Here is your order preview from **${preview.restaurant_name}** (ETA ~${preview.eta_minutes} min):`,
    ...lines,
    `Subtotal: ₹${preview.subtotal_inr} · Delivery: ₹${preview.delivery_fee_inr} · **Total: ₹${preview.total_inr}**`,
    `Safety check: all items verified against your diet & allergen profile.`,
  ];
  if (preview.safety_receipt.warnings.length > 0) {
    parts.push(`Warnings:\n${preview.safety_receipt.warnings.map((w) => `- ${w}`).join('\n')}`);
  }
  if (preview.safety_receipt.requires_high_value_ack) {
    parts.push(
      `Because this order is above ₹2,000, please explicitly confirm that you want to place the order for **₹${preview.total_inr}** (reply "yes, confirm ₹${preview.total_inr}").`,
    );
  } else {
    parts.push('Reply **"yes"** to place this order, or tell me any changes you want.');
  }
  return parts.join('\n');
}

export interface MockStepContext {
  userMessage: string;
  state: AgentSessionState;
  profile: UserProfileSummary;
  stepResults: Array<{ tool: string; isError: boolean; data: unknown }>;
}

/**
 * Deterministic mock planner driving the EXACT same `/mcp` tool loop when no
 * live LLM API keys are configured.
 */
export function decideMockStep(ctx: MockStepContext): MockAction {
  const msg = ctx.userMessage.trim();
  const lower = msg.toLowerCase();
  const called = ctx.stepResults;
  const last = called[called.length - 1];

  // 1. After place_order completes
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
      return {
        kind: 'reply',
        text: `Could not place order: ${err.message ?? 'Unknown error'}. ${err.next_step ?? ''}`.trim(),
      };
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

  // 2. After track_order / cancel_order
  if (last?.tool === 'track_order' || last?.tool === 'cancel_order') {
    if (last.isError) {
      const err = last.data as { message?: string; next_step?: string };
      return { kind: 'reply', text: `${err.message ?? 'Order action failed.'} ${err.next_step ?? ''}`.trim() };
    }
    const ord = last.data as { order_id: string; status: string; restaurant_name: string; minutes_remaining: number; total_inr: number };
    if (last.tool === 'cancel_order') {
      return { kind: 'reply', text: `Order **${ord.order_id}** at ${ord.restaurant_name} has been **${ord.status}**.` };
    }
    return {
      kind: 'reply',
      text: `Order **${ord.order_id}** from ${ord.restaurant_name}: status is **${ord.status}** (${ord.minutes_remaining} min remaining, total ₹${ord.total_inr}).`,
    };
  }

  // 3. After preview_order
  if (last?.tool === 'preview_order') {
    if (last.isError) {
      const err = last.data as { message?: string; next_step?: string };
      return { kind: 'reply', text: `Cannot preview order: ${err.message ?? 'Error'}. ${err.next_step ?? ''}`.trim() };
    }
    const prev = last.data as Parameters<typeof formatPreviewReply>[0];
    return {
      kind: 'reply',
      text: formatPreviewReply(prev),
      statePatch: {
        previewConfirmationId: prev.confirmation_id,
        previewTotalInr: prev.total_inr,
        previewRequiresHighValueAck: prev.safety_receipt.requires_high_value_ack,
        previewShownInPriorTurn: true,
        // Keep false on Turn 1 so Turn 2 "yes" triggers the explicit second confirmation above ₹2,000.
        highValueAskedInPriorTurn: false,
      },
    };
  }

  // 4. After add_to_cart -> automatically preview_order if successful!
  if (last?.tool === 'add_to_cart') {
    if (last.isError) {
      const err = last.data as { error_code?: string; message?: string; next_step?: string };
      return {
        kind: 'reply',
        text: `Blocked: ${err.message ?? 'Could not add item.'} ${err.next_step ?? ''}`.trim(),
      };
    }
    const cart = last.data as {
      restaurant_id: string | null;
      restaurant_name: string | null;
      items: Array<{ dish_id: string; dish_name: string; quantity: number }>;
    };
    const item = cart.items[0];
    if (!item) {
      return { kind: 'reply', text: 'Your cart is now empty.', statePatch: { previewConfirmationId: null, previewShownInPriorTurn: false } };
    }
    // Check if more "usual" items remain to add
    if (lower.includes('usual') && ctx.state.usualSuggestion) {
      const already = new Set(cart.items.map((i) => i.dish_id));
      const nextUsual = ctx.state.usualSuggestion.items.find((i) => !already.has(i.dish_id));
      if (nextUsual) {
        return {
          kind: 'tool',
          tool: 'add_to_cart',
          args: { dish_id: nextUsual.dish_id, quantity: nextUsual.quantity },
        };
      }
    }
    return { kind: 'tool', tool: 'preview_order', args: {} };
  }

  // 5. After get_menu -> pick safe matching dish (or ask if ambiguous, or report blocked)
  if (last?.tool === 'get_menu') {
    if (last.isError) {
      const err = last.data as { message?: string };
      return { kind: 'reply', text: `Could not load menu: ${err.message ?? 'Restaurant not found.'}` };
    }
    const menu = last.data as {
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
    const terms = extractQueryTerms(msg).filter(
      (t) => !menu.restaurant.name.toLowerCase().includes(t),
    );
    const qty = extractQuantity(msg) ?? 1;

    // Handle swap intent ("swap ... for something less spicy")
    const isSwap = /\b(swap|change|replace)\b/.test(lower);
    let candidates = menu.dishes.filter((d) => d.allowed_for_you);
    const blockedMatches = menu.dishes.filter(
      (d) =>
        !d.allowed_for_you &&
        terms.some((t) => d.name.toLowerCase().includes(t) || d.tags.includes(t)),
    );

    if (isSwap && ctx.state.lastAddedDishId) {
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

    // Exact full-name dish match takes absolute priority (even if dish name contains stop-words)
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
    if (maxPrice !== undefined) {
      // Account for ₹40 delivery fee when subtotal < ₹500 so total stays within "under ₹X".
      const dishCap = maxPrice < 500 ? Math.max(0, maxPrice - 40) : maxPrice;
      candidates = candidates.filter((d) => d.price_inr <= dishCap);
    }

    // If user just asked to view/show options without ordering verb, list safe dishes.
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
        return {
          kind: 'reply',
          text: `Sorry, **${b.name}** is blocked for your profile: ${b.blocked_reasons.join('; ')}.`,
        };
      }
      return {
        kind: 'reply',
        text: `No compliant dishes at ${menu.restaurant.name} matched your request (diet: ${ctx.profile.diet}${ctx.profile.allergens.length ? `, allergens: ${ctx.profile.allergens.join(', ')}` : ''}).`,
      };
    }

    // If user explicitly named a single dish or feast, pick it immediately; if ambiguous (>=2 very different dishes), ask ONE question.
    const exactOrUnique = candidates.length === 1 || /\b(thali|feast|platter|bucket|dal|dosa|biryani|dimsum|noodles|curry|bowl|khichdi|pav)\b/.test(lower);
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

    const chosen = candidates[0];
    return {
      kind: 'tool',
      tool: 'add_to_cart',
      args: { dish_id: chosen.id, quantity: qty, replace_cart: true },
    };
  }

  // 6. After search_restaurants -> pick matching restaurant and call get_menu
  if (last?.tool === 'search_restaurants') {
    const data = last.data as { restaurants: SearchRest[] };
    if (!data.restaurants || data.restaurants.length === 0) {
      return {
        kind: 'reply',
        text: `I couldn't find any restaurants matching your filters and profile (${ctx.profile.diet}${ctx.profile.allergens.length ? `, avoiding ${ctx.profile.allergens.join(', ')}` : ''}) in ${ctx.profile.city}.`,
      };
    }

    // Match explicit restaurant name first, then best sample-dish name match, then open + rating.
    const explicit = data.restaurants.find((r) =>
      lower.includes(r.name.toLowerCase().replace(/\s*\(closed\)/i, '').trim()),
    );
    const terms = extractQueryTerms(msg);
    const scoreRest = (r: SearchRest): number => {
      let score = r.is_open ? 2 : 0;
      for (const d of r.sample_dishes) {
        const dn = d.name.toLowerCase();
        if (lower.includes(dn)) score += 20;
        for (const t of terms) {
          if (dn.includes(t)) score += 3;
        }
      }
      if (r.name.toLowerCase().split(/\s+/).some((w) => w.length >= 4 && lower.includes(w))) {
        score += 4;
      }
      return score;
    };
    const ranked = [...data.restaurants].sort(
      (a, b) => scoreRest(b) - scoreRest(a) || b.rating - a.rating,
    );
    const chosen = explicit ?? ranked[0];
    return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: chosen.id } };
  }

  // 7. First step of a new user turn:
  // (a) Explicit confirmation to place a previewed order (English or Hinglish)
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

  // (b) Track order
  if (/\b(track|status|where is my order)\b/.test(lower)) {
    const idMatch = msg.match(/\bord-[a-z0-9-]+\b/i);
    const orderId = idMatch?.[0] ?? ctx.state.lastOrderId;
    if (!orderId) {
      return { kind: 'reply', text: 'Which order ID would you like me to track (for example, `ord-...`)?' };
    }
    return { kind: 'tool', tool: 'track_order', args: { order_id: orderId } };
  }

  // (c) Cancel order
  if (/\b(cancel)\b/.test(lower)) {
    const idMatch = msg.match(/\bord-[a-z0-9-]+\b/i);
    const orderId = idMatch?.[0] ?? ctx.state.lastOrderId;
    if (!orderId) {
      return { kind: 'reply', text: 'Which order ID would you like me to cancel?' };
    }
    return { kind: 'tool', tool: 'cancel_order', args: { order_id: orderId } };
  }

  // (d) "Your usual" reorder shortcut (G2)
  if (/\busual\b/.test(lower) && ctx.state.usualSuggestion) {
    const first = ctx.state.usualSuggestion.items[0];
    if (first) {
      return {
        kind: 'tool',
        tool: 'add_to_cart',
        args: { dish_id: first.dish_id, quantity: first.quantity, replace_cart: true },
      };
    }
  }

  // (e) View cart / preview
  if (/\b(view cart|show cart|my cart|what'?s in my cart)\b/.test(lower)) {
    return { kind: 'tool', tool: 'view_cart', args: {} };
  }
  if (/\b(checkout|preview)\b/.test(lower)) {
    return { kind: 'tool', tool: 'preview_order', args: {} };
  }

  // (f) Multi-turn quantity update ("make it two", "do kar do", "teen kar do")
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
    return {
      kind: 'tool',
      tool: 'add_to_cart',
      args: { dish_id: ctx.state.lastAddedDishId, quantity: qtyChange, mode: 'set' },
    };
  }

  // (g) Multi-turn swap ("swap the paneer for something less spicy")
  if (/\b(swap|replace|switch)\b/.test(lower) && ctx.state.lastRestaurantId) {
    return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: ctx.state.lastRestaurantId } };
  }

  // (h) Ambiguous generic greeting / vague Hinglish or English request -> 3 IST time-of-day suggestions!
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
      const list = tod.suggestions
        .slice(0, 3)
        .map((s) => `- **${s.dish_name}** (${s.restaurant_name}) — ₹${s.price_inr}, ~${s.eta_minutes} min`)
        .join('\n');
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

  // (i) Candidate selection by dish name from prior clarifying question
  if (ctx.state.candidateDishes && ctx.state.candidateDishes.length > 0) {
    const picked = ctx.state.candidateDishes.find((d) =>
      lower.includes(d.name.toLowerCase()),
    );
    if (picked) {
      return {
        kind: 'tool',
        tool: 'add_to_cart',
        args: { dish_id: picked.id, quantity: qtyChange ?? 1, replace_cart: true },
      };
    }
  }

  // (j) Search restaurants matching user request
  const spice = extractSpice(msg);
  const maxPrice = extractMaxPrice(msg);
  const cityMatch = ['bengaluru', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune'].find((c) => lower.includes(c));
  const terms = extractQueryTerms(msg);
  const dishCap = maxPrice !== undefined ? (maxPrice < 500 ? Math.max(0, maxPrice - 40) : maxPrice) : undefined;
  // Multi-word queries are matched token-by-token across restaurant+dish fields in search_restaurants.
  const query = terms.length > 0 && terms.length <= 4 ? terms.join(' ') : undefined;

  return {
    kind: 'tool',
    tool: 'search_restaurants',
    args: {
      ...(cityMatch ? { city: cityMatch } : {}),
      ...(query ? { query } : {}),
      ...(spice ? { spice } : {}),
      ...(dishCap !== undefined ? { max_price: dishCap } : {}),
    },
  };
}
