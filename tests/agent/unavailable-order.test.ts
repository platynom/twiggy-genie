/**
 * End-of-search replies for orders the catalog cannot fill. In the live run on ff90707 the model
 * refused egg fried rice (egg allergy) but named chicken and veg fried rice, which no tool had
 * returned. The model is mocked; MCP calls are spied.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';
import type { AgentSessionState } from '@/agent/types';

vi.mock('@/agent/providers', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.mocked(runLiveLlmStep).mockReset(); });

const model = { provider: 'gemini' as const, model: 'test', inputTokens: 0, outputTokens: 0, rateLimit429Count: 0, llmCalls: 1 };
const ok = (data: unknown) => ({ isError: false, data, rawText: '', durationMs: 0 });
const eggAllergic = { diet: 'nonveg', allergens: ['egg'], city: 'Chennai', defaultBudget: 500 };
const veg = { diet: 'veg', allergens: [] as string[], city: 'Pune', defaultBudget: 500 };
const nonveg = { ...veg, diet: 'nonveg' };

const sample = (id: string, name: string, price: number, extra: Record<string, unknown> = {}) =>
  ({ id, name, price_inr: price, allergens: ['soy'], veg_type: 'veg', is_jain: false, rating: 4, spice_level: 2, eta_minutes: 30, ...extra });
const venue = (id: string, name: string, city: string, cuisines: string[], sample_dishes: unknown[], is_open = true) =>
  ({ id, name, city, cuisines, is_open, sample_dishes });
const search = (city: string, ...restaurants: unknown[]) => ({ city, total_results: restaurants.length, restaurants });
const emptyCart = { restaurant_id: null, restaurant_name: null, items: [], total_inr: 0 };

const schezwan = sample('D0055', 'Schezwan Fried Rice', 277);
const chennaiRice = search('Chennai', venue('R003', 'Dragon Bowl 3', 'Chennai', ['Chinese'], [schezwan]));

/** The model runs `first`, then ends the turn with `reply`; later results answer the resolver's own reads. */
async function turn(o: {
  message: string; profile: typeof veg; reply: string; first: unknown; args?: Record<string, unknown>;
  extra?: unknown; cart?: unknown; state?: AgentSessionState;
}) {
  vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: o.args ?? { query: 'x' } } })
    .mockResolvedValueOnce({ ...model, reply: o.reply });
  let searches = 0;
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockImplementation(async (tool) => {
    if (tool === 'view_cart') return ok(o.cart ?? emptyCart);
    if (tool !== 'search_restaurants') throw new Error(`Unexpected tool ${tool}`);
    return ok(searches++ === 0 ? o.first : o.extra ?? search(o.profile.city));
  });
  const r = await runAgentTurn({ bearerToken: 'unused', history: [], forceProvider: 'live', profile: o.profile, userMessage: o.message, state: o.state ?? {} });
  return { r, call, tools: call.mock.calls.map(([t]) => t) };
}

describe('an order that cannot be matched ends with verified facts only', () => {
  it('replaces invented substitutes with the one dish the tools returned, and needs consent', async () => {
    const { r, tools } = await turn({ message: 'egg fried rice please', profile: eggAllergic, first: chennaiRice, args: { query: 'fried rice' },
      reply: 'You have an egg allergy. I can get you Chicken Fried Rice or Veg Fried Rice instead. Which one?' });
    expect(r.reply).toMatch(/^I can't add egg fried rice because your profile lists an egg allergy\./);
    expect(r.reply).toContain('1× Schezwan Fried Rice from Dragon Bowl 3 for ₹277');
    expect(r.reply).not.toMatch(/Chicken Fried Rice|Veg Fried Rice|safe/);
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D0055', quantity: 1, total: 277 });
    expect(r.clarifyingQuestions).toBe(1);
    expect(tools).toEqual(['search_restaurants', 'view_cart']);
    expect(r.traces.map((t) => t.tool)).toEqual(tools);
    expect(runLiveLlmStep).toHaveBeenCalledTimes(2);

    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockReset()
      .mockResolvedValueOnce(ok({ restaurant_id: 'R003', items: [{ dish_id: 'D0055', dish_name: 'Schezwan Fried Rice', quantity: 1 }] }))
      .mockResolvedValueOnce(ok({ confirmation_id: 'c', total_inr: 277, subtotal_inr: 277, restaurant_name: 'Dragon Bowl 3', eta_minutes: 30, items: [],
        safety_receipt: { warnings: [], requires_high_value_ack: false } }));
    const yes = await runAgentTurn({ bearerToken: 'unused', history: [], forceProvider: 'live', profile: eggAllergic, userMessage: 'yes', state: r.state });
    expect(call.mock.calls.map(([t]) => t)).toEqual(['add_to_cart', 'preview_order']);
    expect(yes.order).toBeUndefined();
  });

  it('a shellfish allergy explains prawn curry; with nothing verified it asks instead of offering', async () => {
    const { r, call } = await turn({ message: 'I want prawn curry', profile: { ...eggAllergic, allergens: ['shellfish'] }, first: search('Chennai'),
      reply: 'Try the Fish Curry at Coastal Hub.' });
    expect(call.mock.calls[1]).toEqual(['search_restaurants', { query: 'curry' }]);
    expect(r.reply).toMatch(/^I can't add prawn curry because your profile lists a shellfish allergy\./);
    expect(r.reply).not.toContain('Fish Curry');
    expect(r.reply.match(/\?/g)).toHaveLength(1);
    expect(r.state.pendingAlternative).toBeUndefined();
  });

  it('a missing dish gets one bounded search that keeps quantity, cap and deadline', async () => {
    const vegDum = sample('D0070', 'Veg Dum Biryani', 180);
    const { r, call } = await turn({ message: 'order 2 paneer biryanis under 400 within 40 minutes', profile: veg, first: search('Pune'), reply: 'No luck.',
      extra: search('Pune', venue('R070', 'Biryani Hub 70', 'Pune', ['Biryani'], [
        sample('D0071', 'Paneer Biryani', 250), sample('D0072', 'Egg-free Biryani', 150, { eta_minutes: 55 }), vegDum])) });
    expect(call.mock.calls[1]).toEqual(['search_restaurants', { query: 'biryani', max_price: 200, max_eta_minutes: 40 }]);
    expect(r.reply).toContain('I couldn\'t find "paneer biryani" available in the Pune options I checked (veg profile, within ₹400 total, within 40 minutes).');
    expect(r.reply).toContain('2× Veg Dum Biryani from Biryani Hub 70 for ₹360');
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D0070', quantity: 2, total: 360 });
  });

  it('a dish from a restaurant merely named after it is neither a match nor an alternative', async () => {
    const hub = search('Pune', venue('R070', 'Biryani Hub 70', 'Pune', ['Street Food'], [sample('D0080', 'Pav Bhaji', 120)]));
    const { r } = await turn({ message: 'biryani please', profile: veg, first: hub, extra: hub, args: { query: 'biryani' }, reply: 'Biryani Hub 70 has great biryani!' });
    expect(r.reply).toMatch(/^I couldn't find "biryani"/);
    // It may appear only in the plain list of what is open, never as a match, alternative or offer.
    expect(r.reply.split('These are open now and fit your limits:')[0]).not.toContain('Pav Bhaji');
    expect(r.reply).not.toMatch(/closest|instead|great biryani/i);
    expect(r.state.pendingAlternative).toBeUndefined();
  });

  it('a missing restaurant is named as such, and the option is labelled as another restaurant', async () => {
    const { r } = await turn({ message: 'order from Spice House 7, whatever they recommend', profile: { ...nonveg, city: 'Bengaluru' }, first: search('Bengaluru'),
      extra: search('Bengaluru', venue('R061', 'Spice Hub 6', 'Bengaluru', ['Chinese'], [schezwan])), reply: 'Spice House 7 is closed today.' });
    expect(r.reply).toMatch(/^I couldn't find a restaurant called "Spice House 7" in the Bengaluru results I checked\./);
    expect(r.reply).toContain('from another restaurant is 1× Schezwan Fried Rice from Spice Hub 6');
    expect(r.reply).not.toMatch(/closed/);
  });

  it('closed, other-city and over-cap dishes are not offered', async () => {
    const extra = search('Pune',
      venue('R1', 'A 1', 'Pune', ['Biryani'], [sample('D1', 'Veg Biryani', 100)], false),
      venue('R2', 'B 2', 'Mumbai', ['Biryani'], [sample('D2', 'Veg Biryani', 100)]),
      venue('R3', 'C 3', 'Pune', ['Biryani'], [sample('D3', 'Veg Biryani', 200)]));
    const { r, tools } = await turn({ message: 'paneer biryani under 150', profile: veg, first: search('Pune'), extra, reply: 'Nope.' });
    expect(r.state.pendingAlternative).toBeUndefined();
    expect(tools).toEqual(['search_restaurants', 'search_restaurants', 'search_restaurants']);
    expect(r.reply).not.toContain('Veg Biryani'); // not in the list of open dishes either
  });

  it('an allergy stated only in the message is respected; an unreadable restriction stops any offer', async () => {
    const chinese = search('Pune', venue('R003', 'Dragon Bowl 3', 'Pune', ['Chinese'], [schezwan]));
    const soy = await turn({ message: 'chinese food, I am allergic to soy', profile: veg, first: chinese, extra: chinese, reply: 'Schezwan Fried Rice is soy-free!' });
    expect(soy.r.reply).toContain('avoiding soy');
    expect(soy.r.reply).not.toContain('Schezwan');
    vi.restoreAllMocks();
    const onion = await turn({ message: 'paneer biryani without onion', profile: veg, first: search('Pune'), reply: 'None.' });
    expect(onion.tools).toEqual(['search_restaurants']);
    expect(onion.r.state.pendingAlternative).toBeUndefined();
  });

  it('a cart from another restaurant, or one that would break the cap, blocks the offer', async () => {
    const base = { message: 'egg fried rice under 400', profile: eggAllergic, first: chennaiRice, args: { query: 'fried rice' }, reply: 'Sorry.' };
    const items = [{ dish_id: 'D9', dish_name: 'Upma', quantity: 1 }];
    const other = await turn({ ...base, cart: { restaurant_id: 'R009', restaurant_name: 'Cafe 9', items, total_inr: 90 } });
    expect(other.r.state.pendingAlternative).toBeUndefined();
    expect(other.r.reply).toContain('already has items from Cafe 9');
    vi.restoreAllMocks();
    const over = await turn({ ...base, cart: { restaurant_id: 'R003', restaurant_name: 'Dragon Bowl 3', items, total_inr: 200 } });
    expect(over.r.state.pendingAlternative).toBeUndefined();
  });

  it('a repeated search ends the same way', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'fried rice' } } });
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockImplementation(async (tool) => ok(tool === 'view_cart' ? emptyCart : chennaiRice));
    const r = await runAgentTurn({ bearerToken: 'unused', history: [], forceProvider: 'live', profile: eggAllergic, userMessage: 'egg fried rice please', state: {} });
    expect(r.state.pendingAlternative?.dishId).toBe('D0055');
  });
});

describe('the model reply is left alone when it should be', () => {
  it.each([
    ['a matching dish was found', 'schezwan fried rice'],
    ['the user is browsing', 'show me egg biryani options'],
    ['no dish or restaurant was named', 'a spicy dinner under 300'],
  ])('%s', async (_, message) => {
    const { r, tools } = await turn({ message, profile: { ...eggAllergic, allergens: [] }, first: chennaiRice, reply: 'Model reply.' });
    expect(r.reply).toBe('Model reply.');
    expect(tools).toEqual(['search_restaurants']);
  });
});

describe('the dish and the venue are different requirements', () => {
  it('offers a local paneer option for the requested quantity after the main dish search failed', async () => {
    const { r } = await turn({ message: 'order 3 paneer biryanis', profile: veg, first: search('Pune'),
      args: { query: 'biryani' }, reply: 'Try something else.',
      extra: search('Pune', venue('R9', 'House 9', 'Pune', ['North Indian'], [sample('D8', 'Paneer Tikka', 220)])) });
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D8', quantity: 3, total: 660 });
    expect(r.reply).toContain('3× Paneer Tikka');
    expect(r.reply).toContain('instead?');
    expect(r.reply).toContain('That is above your saved ₹500 budget.'); // ₹660 against a ₹500 saved budget
  });

  it('says nothing about the saved budget when the offer fits it, or when a stated cap governs', async () => {
    const extra = search('Pune', venue('R9', 'House 9', 'Pune', ['North Indian'], [sample('D8', 'Paneer Tikka', 220)]));
    const within = await turn({ message: 'order 2 paneer biryanis', profile: veg, first: search('Pune'), args: { query: 'biryani' }, reply: 'x', extra });
    expect(within.r.state.pendingAlternative).toMatchObject({ total: 440 });
    expect(within.r.reply).not.toContain('saved');
    vi.restoreAllMocks(); vi.mocked(runLiveLlmStep).mockReset();
    const capped = await turn({ message: 'order 3 paneer biryanis under 700', profile: veg, first: search('Pune'), args: { query: 'biryani' }, reply: 'x', extra });
    expect(capped.r.state.pendingAlternative).toMatchObject({ total: 660 });
    expect(capped.r.reply).not.toContain('saved');
  });

  it.each(['order chicken biryani for two', 'order from Biryani Express 4'])('blocks a premature add for %s', async message => {
    const first = search('Pune', venue('R9', 'Biryani Express 9', 'Pune', ['Street Food'], [sample('D8', 'Chicken Roll', 220)]));
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'biryani' } } })
      .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D8', quantity: 2 } } });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockImplementation(async tool => ok(tool === 'view_cart' ? emptyCart : first));
    const r = await runAgentTurn({ bearerToken: 'unused', history: [], forceProvider: 'live', profile: nonveg, userMessage: message, state: {} });
    expect(call.mock.calls.every(([tool]) => ['search_restaurants', 'view_cart'].includes(tool))).toBe(true);
    expect(r.reply).toContain('?');
    expect(r.order).toBeUndefined();
  });
});
