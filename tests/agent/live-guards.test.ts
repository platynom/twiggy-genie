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
