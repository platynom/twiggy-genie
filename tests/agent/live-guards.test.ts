/**
 * Live-model guards (final stabilization, 27 Dec). Each sequence mirrors a decision Gemini made
 * on production revision cf657f2:
 *  - intent 4 "something nice": search, add an unseen dish, preview, without asking;
 *  - intent 12 "egg fried rice" (egg allergy): silently added and previewed Kung Pao Chicken;
 *  - intent 2 "light jain lunch": the same zero-result search repeated six times.
 * The model is mocked (runLiveLlmStep); MCP calls are spied, so "no call" means "no cart change".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';
import {
  checkRequestedTarget, isVagueFoodRequest, requestedTargetTokens, VAGUE_REQUEST_QUESTION,
} from '@/agent/request-guards';
import { statedAllergens } from '@/agent/unavailable-order';

vi.mock('@/agent/providers', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.mocked(runLiveLlmStep).mockReset(); });

const model = { provider: 'gemini' as const, model: 'test', inputTokens: 0, outputTokens: 0, rateLimit429Count: 0, llmCalls: 1 };
const veg = { diet: 'veg', allergens: [] as string[], city: 'Delhi', defaultBudget: 500 };
const eggAllergic = { diet: 'nonveg', allergens: ['egg'], city: 'Chennai', defaultBudget: 500 };
const base = { bearerToken: 'unused', history: [], forceProvider: 'live' as const };
const ok = (data: unknown) => ({ isError: false, data, rawText: '', durationMs: 0 });
const err = (data: unknown) => ({ isError: true, data, rawText: '', durationMs: 0 });

// Fixtures follow the real tool output: get_menu returns allowed_for_you / blocked_reasons per dish.
const chennaiSearch = { city: 'Chennai', total_results: 1, restaurants: [{ id: 'R120', name: 'Urban Point 120', cuisines: ['Chinese'], is_open: true,
  sample_dishes: [{ id: 'D2991', name: 'Kung Pao Chicken (Large)', price_inr: 184, allergens: ['soy'] }] }] };
const chennaiMenu = { restaurant: { id: 'R120', name: 'Urban Point 120', cuisines: ['Chinese'], is_open: true }, dishes: [
  { id: 'D2991', name: 'Kung Pao Chicken (Large)', price_inr: 184, allergens: ['soy'], is_available: true, allowed_for_you: true, blocked_reasons: [] },
  { id: 'D2995', name: 'Veg Fried Rice', price_inr: 150, allergens: ['soy'], is_available: true, allowed_for_you: true, blocked_reasons: [] },
] };
const cartWith = (dishId: string, name: string, price: number, quantity = 1) => ({ restaurant_id: 'R120', restaurant_name: 'Urban Point 120', is_open: true,
  items: [{ dish_id: dishId, dish_name: name, quantity, unit_price_inr: price, line_total_inr: price * quantity }], subtotal_inr: price * quantity, total_inr: price * quantity, item_count: quantity });
const preview = (total: number) => ({ confirmation_id: 'cid', total_inr: total, subtotal_inr: total, restaurant_name: 'Urban Point 120', eta_minutes: 30,
  items: [{ dish_name: 'Veg Fried Rice', quantity: 1, line_total_inr: total }], safety_receipt: { warnings: [], requires_high_value_ack: false } });

describe('A: a vague request asks one question before anything changes', () => {
  it('A01/A02 intent 4 "something nice" asks one question with no model call and no tool call', async () => {
    const llm = vi.mocked(runLiveLlmStep);
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'something nice', state: {} });
    expect(r.reply).toBe(VAGUE_REQUEST_QUESTION);
    expect((r.reply.match(/\?/g) ?? []).length).toBe(1);
    expect(r.clarifyingQuestions).toBe(1);
    expect(r.state.awaitingClarification).toBe(true);
    expect(llm).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(r.preview).toBeUndefined();
  });

  it('A03/A04/A05/A12 an existing cart, order limit and plan state are left exactly as they were', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const state = { spendCapInr: 400, lastAddedDishId: 'D0001', lastRestaurantId: 'R001' };
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'Get me something good', state });
    expect(call).not.toHaveBeenCalled();
    expect(r.state.spendCapInr).toBe(400);
    expect(r.state.lastAddedDishId).toBe('D0001');
  });

  it('A07/A08 the answer resumes the request through the model and is not asked again', async () => {
    const llm = vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, reply: 'Which cuisine?' })
      .mockResolvedValueOnce({ ...model, reply: 'Here are some spicy options.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ total_results: 0, restaurants: [] }));
    const first = await runAgentTurn({ ...base, profile: veg, userMessage: 'something nice', state: {} });
    const second = await runAgentTurn({ ...base, profile: veg, userMessage: 'Something spicy under ₹300', state: first.state,
      history: [{ role: 'user', content: 'something nice' }, { role: 'assistant', content: first.reply }] });
    expect(llm.mock.calls[0][0].clarificationAnswered).toBe(true);
    expect(call).toHaveBeenCalledWith('search_restaurants', {}); // safe progress instead of a second question
    expect(second.clarifyingQuestions).toBe(0);
  });

  it('A06 a fully specified request goes straight to the model', async () => {
    const llm = vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, reply: 'Looking.' });
    await runAgentTurn({ ...base, profile: veg, userMessage: 'Find a vegetarian dinner under ₹350', state: {} });
    expect(llm).toHaveBeenCalledTimes(1);
  });

  it('A10 a vague "yes" with no preview cannot place an order', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, toolCall: { tool: 'place_order', args: { confirmation_id: 'guessed' } } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'yes', state: { awaitingClarification: true } });
    expect(call).not.toHaveBeenCalled();
    expect(r.order).toBeUndefined();
  });

  it('A11 "make it two" with a single cart item still edits the cart (not treated as vague)', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150)))
      .mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150, 2)))
      .mockResolvedValueOnce(ok(preview(300)));
    await runAgentTurn({ ...base, profile: veg, userMessage: 'make it two', state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['view_cart', 'add_to_cart', 'preview_order']);
  });

  it('A09/A13 paraphrases and Hinglish are recognised; specific requests are not', () => {
    for (const m of ['something nice', 'Something nice.', 'Get me something', 'I am hungry', "I'm starving", 'Kuch achha', 'Kuch bhi achha',
      'Something tasty', 'I want food', 'Get me something good', 'order food', 'what should I eat'])
      expect(isVagueFoodRequest(m), m).toBe(true);
    for (const m of ['Make it two', 'Repeat my usual', 'Find a vegetarian dinner under ₹350', 'Order chicken biryani for two',
      'Plan dinner for four under ₹1,600', 'Something spicy under ₹300 arriving within 30 minutes', 'Show me the menu', 'Preview my order',
      'surprise me', 'you choose', 'kuch spicy dikhao', 'something light', 'a dessert', 'yes', 'no'])
      expect(isVagueFoodRequest(m), m).toBe(false);
  });
});

describe('B: a substitute is offered, never silently added', () => {
  const eggTurn = () => {
    vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'fried rice' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2991', quantity: 1 } } });
    return vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce(ok(chennaiSearch)).mockResolvedValueOnce(ok(chennaiMenu));
  };

  it('B01/B02/B04 intent 12: Kung Pao Chicken for "egg fried rice" becomes a question; the cart is not touched', async () => {
    const call = eggTurn();
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'egg fried rice please', state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['search_restaurants', 'get_menu']);
    expect(r.reply).toMatch(/^I can't add egg fried rice because your profile lists an egg allergy\./);
    expect(r.reply).toContain('Kung Pao Chicken (Large) from Urban Point 120 for ₹184');
    expect(r.reply).toContain('The catalog lists its allergens as soy, which does not include egg.');
    expect(r.reply.trim().endsWith('Would you like me to add it instead?')).toBe(true);
    expect(r.clarifyingQuestions).toBe(1);
    expect(r.preview).toBeUndefined();
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D2991', quantity: 1, total: 184 });
  });

  it('B03 a related alternative (Veg Fried Rice) is still offered, not added, because egg was asked for', async () => {
    vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 1 } } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu));
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'egg fried rice please', state: {} });
    expect(call).toHaveBeenCalledTimes(1);
    expect(r.reply).toContain('Veg Fried Rice');
    expect(r.state.pendingAlternative?.dishId).toBe('D2995');
  });

  it('B05/B13 "yes" adds exactly the offered dish and previews it; it never places an order', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150)))
      .mockResolvedValueOnce(ok(preview(150)));
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'yes',
      state: { pendingAlternative: { dishId: 'D2995', quantity: 1, total: 150, filters: {}, jain: false }, awaitingClarification: true } });
    expect(call.mock.calls).toEqual([['add_to_cart', { dish_id: 'D2995', quantity: 1 }], ['preview_order', {}]]);
    expect(r.order).toBeUndefined();
    expect(r.state.previewShownInPriorTurn).toBe(true);
    expect(vi.mocked(runLiveLlmStep)).not.toHaveBeenCalled();
  });

  it('B06 "no" leaves the cart alone', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'no',
      state: { pendingAlternative: { dishId: 'D2995', quantity: 1, total: 150, filters: {}, jain: false } } });
    expect(call).not.toHaveBeenCalled();
    expect(r.state.pendingAlternative).toBeUndefined();
  });

  it('B07/B10/B11 the server re-checks the accepted dish; a refusal leaves the cart unchanged and previews nothing', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce(err({ error_code: 'ALLERGEN_VIOLATION', message: 'Veg Fried Rice contains egg, which is in your allergy list.' }));
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'yes please',
      state: { pendingAlternative: { dishId: 'D2995', quantity: 1, total: 150, filters: {}, jain: false } } });
    expect(call).toHaveBeenCalledTimes(1);
    expect(r.reply).toContain('Your cart was not changed.');
    expect(r.preview).toBeUndefined();
  });

  it('B08 an offer is valid for the next reply only', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, reply: 'Okay.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const mid = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'what else is there',
      state: { pendingAlternative: { dishId: 'D2995', quantity: 1, total: 150, filters: {}, jain: false } } });
    expect(mid.state.pendingAlternative).toBeUndefined();
    await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'yes', state: mid.state });
    expect(call).not.toHaveBeenCalledWith('add_to_cart', expect.anything());
  });

  it('B14 equivalent phrasings behave the same', () => {
    const dish = { id: 'D2991', name: 'Kung Pao Chicken (Large)', price_inr: 184, allergens: ['soy'], restaurant_name: 'Urban Point 120', cuisines: ['Chinese'], source: 'menu' as const, eligible: true, ineligibleReasons: [] };
    for (const m of ['egg fried rice please', 'I want egg fried rice', 'can I get egg fried rice', 'egg fried rice for one'])
      expect(checkRequestedTarget(m, dish, eggAllergic), m).toMatchObject({ ok: false, conflicts: [{ word: 'egg' }] });
  });

  it('an exact match is added without a question', async () => {
    vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 1 } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: {} } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(preview(150)));
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'veg fried rice please', state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['get_menu', 'add_to_cart', 'preview_order']);
    expect(r.clarifyingQuestions).toBe(0);
  });

  it('target words ignore quantities, budgets, diets and "no X" / "allergic to X" / "X free"', () => {
    expect(requestedTargetTokens('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian')).toEqual([]);
    expect(requestedTargetTokens('get me a light jain lunch')).toEqual([]);
    expect(requestedTargetTokens('jain food, gluten free')).toEqual([]);
    expect(requestedTargetTokens('chinese food, I am allergic to soy')).toEqual(['chinese']);
    expect(requestedTargetTokens('chicken biryani for two')).toEqual(['chicken', 'biryani']);
    expect(requestedTargetTokens('Find a vegetarian dinner under ₹350')).toEqual([]);
  });
});

describe('an allergen ruled out only in the message', () => {
  const chinese = (allergens: string[] | null) => ({ ...chennaiMenu, dishes: [{ ...chennaiMenu.dishes[1], allergens }] });
  const modelAdds = () => vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 1 } } });
  const userMessage = 'chinese food, I am allergic to soy';

  it.each<[string, string[] | null]>([['listed', ['soy']], ['unknown', null]])('blocks the add when the allergen is %s', async (_, allergens) => {
    modelAdds().mockResolvedValueOnce({ ...model, reply: 'Nothing suitable was found.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chinese(allergens)));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage, state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['get_menu']);
    expect(vi.mocked(runLiveLlmStep).mock.calls.at(-1)?.[0].toolObservations.at(-1))
      .toMatchObject({ tool: 'add_to_cart', isError: true, data: { error_code: 'DISH_NOT_ALLOWED' } });
    expect(r.preview).toBeUndefined();
  });

  it('still adds a matching dish that does not list it', async () => {
    modelAdds().mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: {} } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chinese(['gluten'])))
      .mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(preview(150)));
    await runAgentTurn({ ...base, profile: veg, userMessage, state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['get_menu', 'add_to_cart', 'preview_order']);
  });

  it('reads the common phrasings and ignores requests without one', () => {
    expect(statedAllergens('Something spicy without peanuts')).toEqual(['peanut']);
    expect(statedAllergens('a vegetarian dinner without dairy under 350')).toEqual(['dairy']);
    expect(statedAllergens('jain food, gluten free')).toEqual(['gluten']);
    expect(statedAllergens('egg fried rice please')).toEqual([]);
  });
});

describe('a diet stated only in the message (the saved profile is wider)', () => {
  const chicken = { id: 'D2991', name: 'Kung Pao Chicken (Large)', price_inr: 184, allergens: [], veg_type: 'nonveg', is_jain: false, is_available: true, allowed_for_you: true, blocked_reasons: [] };
  const vegRice = { ...chicken, id: 'D2995', name: 'Veg Fried Rice', price_inr: 150, veg_type: 'veg' };
  const jainRice = { ...vegRice, id: 'D2996', name: 'Jeera Rice', is_jain: true };
  const nonveg = { diet: 'nonveg', allergens: [], city: 'Chennai', defaultBudget: 500 };
  async function pick(userMessage: string, dishId: string) {
    vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: dishId, quantity: 1 } } })
      .mockResolvedValue({ ...model, reply: 'Done.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ ...chennaiMenu, dishes: [chicken, vegRice, jainRice] }));
    await runAgentTurn({ ...base, profile: nonveg, userMessage, state: {} });
    return call.mock.calls.some(([t]) => t === 'add_to_cart');
  }

  it.each([
    ['Vegetarian dinner under ₹400', 'D2991', false],
    ['Vegetarian dinner under ₹400', 'D2995', true],
    ['a vegetarian dinner without eggs', 'D2991', false],
    ['Find a Jain-friendly meal', 'D2995', false],
    ['Find a Jain-friendly meal', 'D2996', true],
    ['non-veg dinner please', 'D2991', true],
    ['something spicy, not vegetarian', 'D2991', true],
  ])('%s with %s: added = %s', async (message, dishId, added) => {
    expect(await pick(message, dishId)).toBe(added);
  });
});

describe('questions about orders, abilities and allergens (live-site review, 27 Dec)', () => {
  const order = { order_id: 'ord-1', status: 'OUT_FOR_DELIVERY', restaurant_name: 'Chaat Hub 1', minutes_remaining: 12, total_inr: 286, eta_minutes: 41 };
  const track = { ...model, toolCall: { tool: 'track_order' as const, args: { order_id: 'ord-1' } } };

  it('"track my order" answers from the tracking result, even if the model would repeat the call', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue(track);
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(order));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'track my order', state: { lastOrderId: 'ord-1' } });
    expect(call).toHaveBeenCalledTimes(1);
    expect(r.reply).toBe('Order **ord-1** from Chaat Hub 1 is out for delivery, about 12 min to go. Total ₹286.');
    expect(r.state.awaitingClarification).toBeFalsy();
  });

  it('a delivered order has no time left in the text', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue(track);
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ ...order, status: 'DELIVERED', minutes_remaining: 0 }));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'where is my order?', state: { lastOrderId: 'ord-1' } });
    expect(r.reply).toBe('Order **ord-1** from Chaat Hub 1 has been delivered. Total ₹286.');
  });

  it('"cancel my order" may track first, cancels once and reports it', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(track).mockResolvedValue({ ...model, toolCall: { tool: 'cancel_order', args: { order_id: 'ord-1' } } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok({ ...order, status: 'PLACED' })).mockResolvedValue(ok({ ...order, status: 'CANCELLED' }));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'cancel my order', state: { lastOrderId: 'ord-1' } });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['track_order', 'cancel_order']);
    expect(r.reply).toBe('Order **ord-1** from Chaat Hub 1 has been cancelled.');
  });

  it.each(['what can you do?', 'help', 'How does this work?'])('"%s" is answered directly, also right after a greeting', async (userMessage) => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage, state: { awaitingClarification: true } });
    expect(call).not.toHaveBeenCalled();
    expect(runLiveLlmStep).not.toHaveBeenCalled();
    expect(r.reply).toContain('nothing is ordered until you say yes');
    expect(r.state.awaitingClarification).toBe(false);
  });

  const ask = 'does medu vada contain peanuts?';
  const claim = 'Medu vada is typically made from urad dal and does not contain peanuts. I can find a safe one for you!';
  it('an allergen answer without a lookup is sent back, and the catalog-based answer is used', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, reply: claim })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'medu vada' } } })
      .mockResolvedValueOnce({ ...model, reply: 'The catalog lists no allergens for Medu Vada at Urban Point 120.' });
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(chennaiSearch));
    const r = await runAgentTurn({ ...base, profile: { ...veg, allergens: ['peanut'] }, userMessage: ask, state: {} });
    expect(r.reply).toBe('The catalog lists no allergens for Medu Vada at Urban Point 120.');
  });

  it('a second answer without a lookup is replaced: no unverified allergen claim reaches the user', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, reply: claim });
    const r = await runAgentTurn({ ...base, profile: { ...veg, allergens: ['peanut'] }, userMessage: ask, state: {} });
    expect(r.reply).not.toMatch(/does not contain|safe/);
    expect(r.reply).toContain('only from the allergens recorded in the catalog');
  });
});

describe('the model cannot invent a limit or stop between cart and preview (live run on 17605ce)', () => {
  const menuThenAdd = (args: Record<string, unknown>) => vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 2, ...args } } });

  it('a max_total_inr the user never stated is not sent', async () => {
    menuThenAdd({ max_total_inr: 500 }).mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: { max_total_inr: 500 } } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 300))).mockResolvedValueOnce(ok(preview(300)));
    await runAgentTurn({ ...base, profile: veg, userMessage: 'veg fried rice for two', state: {} });
    expect(call.mock.calls.slice(1)).toEqual([['add_to_cart', { dish_id: 'D2995', quantity: 2 }], ['preview_order', {}]]);
  });

  it('a stated limit still replaces whatever the model sent', async () => {
    menuThenAdd({ max_total_inr: 9999 }).mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: {} } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 300))).mockResolvedValueOnce(ok(preview(300)));
    await runAgentTurn({ ...base, profile: veg, userMessage: 'veg fried rice for two under ₹400', state: {} });
    expect(call.mock.calls[1]?.[1]).toMatchObject({ max_total_inr: 400 });
    expect(call.mock.calls[2]?.[1]).toMatchObject({ max_total_inr: 400 });
  });

  it('a limit stored on the server is reported without an empty amount', async () => {
    menuThenAdd({});
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu))
      .mockResolvedValueOnce({ isError: true, data: { error_code: 'BUDGET_EXCEEDED', message: 'This change would bring the order to ₹300.' }, rawText: '', durationMs: 0 });
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'veg fried rice for two', state: {} });
    expect(r.reply).toContain('or raise your limit?');
    expect(r.reply).not.toContain('₹ limit');
  });

  it('adding a dish and then only talking still ends in a preview', async () => {
    menuThenAdd({}).mockResolvedValue({ ...model, reply: 'I added it to your cart!' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 300))).mockResolvedValueOnce(ok(preview(300)));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'veg fried rice for two', state: {} });
    expect(call.mock.calls.at(-1)?.[0]).toBe('preview_order');
    expect(r.preview).toBeDefined();
    expect(r.order).toBeUndefined();
  });

  it('removing a dish does not trigger a preview', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 0 } } }).mockResolvedValue({ ...model, reply: 'Removed.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ restaurant_id: null, restaurant_name: null, items: [], total_inr: 0 }));
    await runAgentTurn({ ...base, profile: veg, userMessage: 'take the fried rice out please', state: {} });
    expect(call.mock.calls.map(([t]) => t)).not.toContain('preview_order');
  });

  it('an allergen question that finds nothing says why, not "no match"', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'lemon rice' } } });
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ city: 'Pune', total_results: 0, restaurants: [] }));
    const r = await runAgentTurn({ ...base, profile: { ...veg, allergens: ['peanut'] }, userMessage: 'does lemon rice have peanuts?', state: {} });
    expect(r.reply).toBe("I couldn't confirm that from the catalog. Search shows only dishes that fit your saved diet and allergies, so a dish that lists one of your allergens won't appear. Name the restaurant and I'll check its menu.");
  });
});

describe('one restaurant per cart: clearing needs the user\'s yes', () => {
  const conflict = { isError: true, data: { error_code: 'DIFFERENT_RESTAURANT_IN_CART', message: 'Your cart currently contains items from restaurant "R085".', next_step: 'Ask the user' }, rawText: '', durationMs: 0 };
  const dosaCart = { restaurant_id: 'R085', restaurant_name: 'Sweet Corner 85', items: [{ dish_id: 'D2110', dish_name: 'Masala Dosa', quantity: 1, unit_price_inr: 272 }], total_inr: 272 };
  const modelAdds = (args: Record<string, unknown>) => vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 1, ...args } } });

  it('a model-supplied replace_cart is not sent; the user is asked with both sides named', async () => {
    modelAdds({ replace_cart: true });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(conflict).mockResolvedValueOnce(ok(dosaCart));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'add veg fried rice from another place', state: {} });
    expect(call.mock.calls[1]).toEqual(['add_to_cart', { dish_id: 'D2995', quantity: 1 }]);
    expect(r.reply).toBe('Your cart has 1× Masala Dosa from Sweet Corner 85, and one order can come from only one restaurant. Should I clear it and add 1× Veg Fried Rice from Urban Point 120 for ₹150 instead?');
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D2995', quantity: 1, replaceCart: true });
  });

  it('yes clears and previews; no leaves the cart alone', async () => {
    const state = { pendingAlternative: { dishId: 'D2995', quantity: 1, total: 150, filters: {}, jain: false, replaceCart: true } };
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(preview(150)));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'yes', state });
    expect(call.mock.calls).toEqual([['add_to_cart', { dish_id: 'D2995', quantity: 1, replace_cart: true }], ['preview_order', {}]]);
    expect(r.order).toBeUndefined();
    call.mockClear();
    await runAgentTurn({ ...base, profile: veg, userMessage: 'no', state });
    expect(call).not.toHaveBeenCalled();
  });

  it('replace_cart is kept when the user asked for it', async () => {
    modelAdds({ replace_cart: true }).mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: {} } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(chennaiMenu)).mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(preview(150)));
    await runAgentTurn({ ...base, profile: veg, userMessage: 'clear my cart and get veg fried rice', state: {} });
    expect(call.mock.calls[1]?.[1]).toMatchObject({ replace_cart: true });
  });

  it('a turn that changed the cart never ends with "couldn\'t find a match"', async () => {
    const view = { ...model, toolCall: { tool: 'view_cart' as const, args: {} } };
    modelAdds({}).mockResolvedValue(view);
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockImplementation(async (tool) => ok(tool === 'get_menu' ? chennaiMenu : tool === 'preview_order' ? preview(150) : cartWith('D2995', 'Veg Fried Rice', 150)));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'veg fried rice', state: {} });
    expect(r.preview).toBeDefined();
    expect(r.reply).not.toContain("couldn't find");
  });
});

describe('"order my usual" with the live model', () => {
  const usual = { restaurant_id: 'R120', restaurant_name: 'Urban Point 120', items: [{ dish_id: 'D2995', dish_name: 'Veg Fried Rice', quantity: 2 }, { dish_id: 'D2996', dish_name: 'Jeera Rice', quantity: 1 }] };
  it('adds exactly the usual items and previews, without the model', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(cartWith('D2996', 'Jeera Rice', 90))).mockResolvedValueOnce(ok(preview(390)));
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'Order my usual', state: { usualSuggestion: usual } });
    expect(call.mock.calls).toEqual([['add_to_cart', { dish_id: 'D2995', quantity: 2 }], ['add_to_cart', { dish_id: 'D2996', quantity: 1 }], ['preview_order', {}]]);
    expect(runLiveLlmStep).not.toHaveBeenCalled();
    expect(r.preview).toBeDefined();
    expect(r.order).toBeUndefined();
  });
  it('does not invent one when there is none', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'order my usual', state: {} });
    expect(call).not.toHaveBeenCalled();
    expect(r.reply).toBe("I don't have a usual order for you yet. What would you like today?");
  });
  it('stops with the reason if the server refuses an item', async () => {
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce({ isError: true, data: { error_code: 'RESTAURANT_CLOSED', message: 'Urban Point 120 is closed.' }, rawText: '', durationMs: 0 });
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'order my usual', state: { usualSuggestion: usual } });
    expect(r.reply).toBe('Urban Point 120 is closed. Your cart was not changed.');
    expect(r.preview).toBeUndefined();
  });
});

describe('declining an offered alternative', () => {
  const offered = { pendingAlternative: { dishId: 'D1301', quantity: 2, total: 272, filters: {}, jain: false } };
  it.each(['no', 'no thanks', 'No, thank you.', 'nope, leave it', 'never mind', 'not now'])('"%s" ends it: no model call, no tool call, offer gone', async (userMessage) => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage, state: offered });
    expect(call).not.toHaveBeenCalled();
    expect(runLiveLlmStep).not.toHaveBeenCalled();
    expect(r.reply).toBe("Okay, I haven't added it. Your cart is unchanged. Tell me if you'd like something else.");
    expect(r.state.pendingAlternative).toBeUndefined();
  });

  it('a decline that names something else is a new request', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, reply: 'Okay.' });
    await runAgentTurn({ ...base, profile: veg, userMessage: 'no, I want paneer tikka', state: offered });
    expect(runLiveLlmStep).toHaveBeenCalled();
  });
});

describe('a generic question after suitable dishes were found (live run on d357645)', () => {
  // The model searched, got open restaurants with allowed dishes, then asked "What specific dish or
  // cuisine would you like to order today?" for a request that already said what kind of food.
  const generic = 'What specific dish or cuisine would you like to order today?';
  const found = chennaiSearch;
  const jain = { diet: 'jain', allergens: ['gluten'], city: 'Chennai', defaultBudget: 500 };
  const searchThen = (reply: string) => vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: { city: 'Chennai' } } })
    .mockResolvedValueOnce({ ...model, reply });
  const lastObs = () => vi.mocked(runLiveLlmStep).mock.calls.at(-1)?.[0].toolObservations.at(-1);

  it('is sent back once, and the model can then choose and preview', async () => {
    searchThen(generic)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R120' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D2995', quantity: 1 } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'preview_order', args: {} } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(found)).mockResolvedValueOnce(ok(chennaiMenu))
      .mockResolvedValueOnce(ok(cartWith('D2995', 'Veg Fried Rice', 150))).mockResolvedValueOnce(ok(preview(150)));
    const r = await runAgentTurn({ ...base, profile: jain, userMessage: 'jain food, gluten free', state: {} });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['search_restaurants', 'get_menu', 'add_to_cart', 'preview_order']);
    expect(r.preview).toBeDefined();
    expect(r.order).toBeUndefined(); // a preview only: ordering still needs the user's yes
    expect(r.clarifyingQuestions).toBe(0);
  });

  it('happens at most once: a second generic question is shown to the user', async () => {
    searchThen(generic).mockResolvedValueOnce({ ...model, reply: generic });
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(found));
    const r = await runAgentTurn({ ...base, profile: jain, userMessage: 'jain food, gluten free', state: {} });
    expect(lastObs()).toMatchObject({ isError: true, data: { error_code: 'OPTIONS_ALREADY_FOUND' } });
    expect(runLiveLlmStep).toHaveBeenCalledTimes(3);
    expect(r.reply).toBe(generic);
    expect(r.state.awaitingClarification).toBe(true);
  });

  it.each([
    ['a question that names an option it found', 'I found Urban Point 120 with Chinese dishes. Would you like something from there?', found],
    ['a generic question when nothing suitable was found', generic, { city: 'Chennai', total_results: 0, restaurants: [] }],
    ['a generic question when every match is closed', generic, { ...found, restaurants: [{ ...found.restaurants[0], is_open: false }] }],
  ])('does not interfere with %s', async (_, reply, data) => {
    searchThen(reply);
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(data));
    await runAgentTurn({ ...base, profile: jain, userMessage: 'jain food, gluten free', state: {} });
    expect(JSON.stringify(vi.mocked(runLiveLlmStep).mock.calls)).not.toContain('OPTIONS_ALREADY_FOUND');
  });
});

describe('other live-model guards', () => {
  it('a dish ID that no tool returned this turn is sent back to the model, never to the server', async () => {
    vi.mocked(runLiveLlmStep)
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D0801', quantity: 1 } } })
      .mockResolvedValueOnce({ ...model, reply: 'Which dish would you like from the menu?' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: veg, userMessage: 'add dal makhani', state: {} });
    expect(call).not.toHaveBeenCalled();
    const obs = vi.mocked(runLiveLlmStep).mock.calls[1][0].toolObservations;
    expect(obs.at(-1)).toMatchObject({ tool: 'add_to_cart', isError: true, data: { error_code: 'DISH_NOT_CHECKED' } });
    expect(r.clarifyingQuestions).toBe(1);
  });

  it('C11 a repeated identical search is not re-run, and a second repeat ends the turn honestly', async () => {
    const search = { ...model, toolCall: { tool: 'search_restaurants', args: { city: 'Mumbai', cuisine: 'Jain' } } };
    vi.mocked(runLiveLlmStep).mockResolvedValue(search);
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ total_results: 0, restaurants: [] }));
    const r = await runAgentTurn({ ...base, profile: { ...veg, diet: 'jain', city: 'Mumbai' }, userMessage: 'get me a light jain lunch', state: {} });
    expect(call).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runLiveLlmStep)).toHaveBeenCalledTimes(3);
    expect(r.reply).toContain("couldn't find a match");
    expect((r.reply.match(/\?/g) ?? []).length).toBe(1);
  });
});
