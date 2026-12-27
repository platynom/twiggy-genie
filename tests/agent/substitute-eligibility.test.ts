/**
 * Independent review (27 Dec, revision 59015a8): with an egg allergy, "egg fried rice please" and a
 * menu containing D0114 Chicken Kathi Roll (Large) — catalog allergens gluten + egg, so get_menu
 * returns allowed_for_you: false — Genie offered it as an alternative and claimed "Its recorded
 * allergens don't include egg". An ineligible dish must never be offered, and no allergen
 * reassurance may be printed unless the catalog data supports it.
 * The model is mocked (runLiveLlmStep); MCP calls are spied.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';
import { alternativeOffer, checkRequestedTarget, findObservedDish } from '@/agent/request-guards';

vi.mock('@/agent/providers', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.mocked(runLiveLlmStep).mockReset(); });

const model = { provider: 'gemini' as const, model: 'test', inputTokens: 0, outputTokens: 0, rateLimit429Count: 0, llmCalls: 1 };
const base = { bearerToken: 'unused', history: [], forceProvider: 'live' as const };
const ok = (data: unknown) => ({ isError: false, data, rawText: '', durationMs: 0 });
const eggAllergic = { diet: 'nonveg', allergens: ['egg'], city: 'Chennai', defaultBudget: 500 };

type MenuDish = { id: string; name: string; price_inr: number; allergens: string[] | null; veg_type?: string; is_jain?: boolean; is_available?: boolean; allowed_for_you: boolean; blocked_reasons: string[] };
const menu = (dishes: MenuDish[], isOpen = true) => ({ restaurant: { id: 'R005', name: 'Roll Point 5', cuisines: ['Street Food'], is_open: isOpen }, dishes });
const D0114: MenuDish = { id: 'D0114', name: 'Chicken Kathi Roll (Large)', price_inr: 143, allergens: ['gluten', 'egg'], veg_type: 'nonveg', is_available: true,
  allowed_for_you: false, blocked_reasons: ['Contains allergen: egg'] };
const vegRoll: MenuDish = { id: 'D0120', name: 'Paneer Kathi Roll', price_inr: 120, allergens: ['gluten', 'dairy'], veg_type: 'veg', is_available: true, allowed_for_you: true, blocked_reasons: [] };
const friedRice: MenuDish = { id: 'D0130', name: 'Veg Fried Rice', price_inr: 150, allergens: ['soy'], veg_type: 'veg', is_available: true, allowed_for_you: true, blocked_reasons: [] };
const unknownAllergens: MenuDish = { id: 'D0140', name: 'Masala Fried Rice', price_inr: 130, allergens: null, veg_type: 'veg', is_available: true,
  allowed_for_you: false, blocked_reasons: ['Allergen data missing (fail-closed)'] };

/** One live turn: the model reads the menu and tries to add `dishId` for "egg fried rice please". */
async function egg(dishes: MenuDish[], dishId: string, opts: { profile?: typeof eggAllergic; state?: Record<string, unknown>; isOpen?: boolean } = {}) {
  vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R005' } } })
    .mockResolvedValueOnce({ ...model, toolCall: { tool: 'add_to_cart', args: { dish_id: dishId, quantity: 1 } } })
    .mockResolvedValueOnce({ ...model, reply: 'I could not find a suitable alternative for egg fried rice that fits your profile.' });
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce(ok(menu(dishes, opts.isOpen)));
  const r = await runAgentTurn({ ...base, profile: opts.profile ?? eggAllergic, userMessage: 'egg fried rice please', state: opts.state ?? {} });
  return { r, call, obs: vi.mocked(runLiveLlmStep).mock.calls.at(-1)?.[0].toolObservations ?? [] };
}

describe('an ineligible dish is never offered', () => {
  it('1/5/11/12 D0114 (egg + gluten, allowed_for_you false) is not offered, no reassurance, no pendingAlternative', async () => {
    const { r, call, obs } = await egg([D0114], 'D0114');
    expect(r.reply).not.toMatch(/Kathi Roll/);
    expect(r.reply).not.toMatch(/don't include egg|allergens don.t include/i);
    expect(r.state.pendingAlternative).toBeUndefined();
    expect(call.mock.calls.map(([t]) => t)).toEqual(['get_menu']); // never sent to add_to_cart either
    expect(obs.at(-1)).toMatchObject({ tool: 'add_to_cart', isError: true, data: { error_code: 'DISH_NOT_ALLOWED' } });
    expect(JSON.stringify(obs.at(-1))).toMatch(/egg/);
  });

  it('2/3 any conflicting allergen blocks it (gluten restriction, multi-allergen dish)', async () => {
    const glutenFree = { ...eggAllergic, allergens: ['gluten'] };
    const blocked = { ...vegRoll, allowed_for_you: false, blocked_reasons: ['Contains allergen: gluten'] };
    const { r } = await egg([blocked], 'D0120', { profile: glutenFree });
    expect(r.state.pendingAlternative).toBeUndefined();
    expect(r.reply).not.toMatch(/Paneer Kathi Roll/);
  });

  it('4 unknown allergen data stays fail-closed: not offered', async () => {
    const { r } = await egg([unknownAllergens], 'D0140');
    expect(r.state.pendingAlternative).toBeUndefined();
    expect(r.reply).not.toMatch(/Masala Fried Rice/);
  });

  it('6 an unavailable dish is not offered, and nothing on a closed restaurant is offered', async () => {
    const gone = { ...friedRice, is_available: false, allowed_for_you: false, blocked_reasons: ['Currently unavailable'] };
    expect((await egg([gone], 'D0130')).r.state.pendingAlternative).toBeUndefined();
    vi.restoreAllMocks();
    expect((await egg([friedRice], 'D0130', { isOpen: false })).r.state.pendingAlternative).toBeUndefined();
  });

  it('7/8 diet conflicts follow the catalog verdict (veg user vs nonveg dish, Jain user vs non-Jain veg dish)', async () => {
    const veg = { ...eggAllergic, diet: 'veg', allergens: [] };
    const chicken = { ...D0114, allergens: ['gluten'], blocked_reasons: ['Not vegetarian'] };
    expect((await egg([chicken], 'D0114', { profile: veg })).r.state.pendingAlternative).toBeUndefined();
    vi.restoreAllMocks();
    const jain = { ...eggAllergic, diet: 'jain', allergens: [] };
    const notJain = { ...vegRoll, allowed_for_you: false, blocked_reasons: ['Not Jain-friendly'] };
    expect((await egg([notJain], 'D0120', { profile: jain })).r.state.pendingAlternative).toBeUndefined();
  });

  it('15 an alternative whose price alone is over the stated order limit is not offered', async () => {
    const { r } = await egg([friedRice], 'D0130', { state: { spendCapInr: 100 } });
    expect(r.state.pendingAlternative).toBeUndefined();
  });
});

describe('a compliant alternative is still offered, honestly', () => {
  it('9/10/20 intent 12: an eligible related dish is offered with a grounded allergen statement and needs consent', async () => {
    const { r, call } = await egg([D0114, friedRice], 'D0130');
    expect(call.mock.calls.map(([t]) => t)).toEqual(['get_menu']);
    expect(r.reply).toMatch(/^I can't add egg fried rice because your profile lists an egg allergy\./);
    expect(r.reply).toContain('1× Veg Fried Rice from Roll Point 5 for ₹150');
    expect(r.reply).toContain('The catalog lists its allergens as soy, which does not include egg.');
    expect(r.reply.trim().endsWith('Would you like me to add it instead?')).toBe(true);
    expect(r.state.pendingAlternative).toMatchObject({ dishId: 'D0130', quantity: 1, total: 150 });
  });

  it('13/16 accepting revalidates on the server and only previews; a refusal changes nothing', async () => {
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool')
      .mockResolvedValueOnce({ isError: true, data: { error_code: 'ALLERGEN_VIOLATION', message: 'Veg Fried Rice is not allowed for your profile.' }, rawText: '', durationMs: 0 });
    const r = await runAgentTurn({ ...base, profile: eggAllergic, userMessage: 'yes',
      state: { pendingAlternative: { dishId: 'D0130', quantity: 1, total: 150, filters: {}, jain: false } } });
    expect(call.mock.calls).toEqual([['add_to_cart', { dish_id: 'D0130', quantity: 1 }]]);
    expect(r.order).toBeUndefined();
    expect(r.preview).toBeUndefined();
    expect(r.reply).toContain('Your cart was not changed.');
  });

  it('14 a profile changed after the offer is enforced at acceptance (server verdict), and the offer lasts one turn', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, reply: 'Okay.' });
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, profile: { ...eggAllergic, allergens: ['egg', 'soy'] }, userMessage: 'actually what else is there',
      state: { pendingAlternative: { dishId: 'D0130', quantity: 1, total: 150, filters: {}, jain: false } } });
    expect(r.state.pendingAlternative).toBeUndefined();
    expect(call).not.toHaveBeenCalledWith('add_to_cart', expect.anything());
  });
});

describe('helpers', () => {
  it('18 search samples and menu entries get consistent eligibility', () => {
    const fromMenu = findObservedDish([{ tool: 'get_menu', isError: false, data: menu([D0114]) }], 'D0114');
    expect(fromMenu).toMatchObject({ eligible: false, ineligibleReasons: ['Contains allergen: egg'] });
    // search_restaurants only returns profile-compliant, available dishes; a closed restaurant is ineligible
    const search = (isOpen: boolean) => ({ restaurants: [{ name: 'Roll Point 5', cuisines: ['Street Food'], is_open: isOpen, sample_dishes: [{ id: 'D0130', name: 'Veg Fried Rice', price_inr: 150, allergens: ['soy'] }] }] });
    expect(findObservedDish([{ tool: 'search_restaurants', isError: false, data: search(true) }], 'D0130')).toMatchObject({ eligible: true });
    expect(findObservedDish([{ tool: 'search_restaurants', isError: false, data: search(false) }], 'D0130')).toMatchObject({ eligible: false });
  });

  it('11 alternativeOffer never asserts an allergen fact the data does not support', () => {
    const base = { id: 'X', name: 'Dish', price_inr: 100, restaurant_name: 'R', cuisines: [], source: 'menu' as const, eligible: true, ineligibleReasons: [] };
    const check = checkRequestedTarget('egg fried rice', { ...base, allergens: ['soy'] }, eggAllergic);
    expect(alternativeOffer('egg fried rice', { ...base, allergens: ['gluten', 'egg'] }, check, 1, ['egg'])).not.toMatch(/does not include|don't include/);
    expect(alternativeOffer('egg fried rice', { ...base, allergens: null }, check, 1, ['egg'])).not.toMatch(/does not include|don't include|no allergens/);
    expect(alternativeOffer('egg fried rice', { ...base, allergens: [] }, check, 1, ['egg'])).toContain('The catalog lists no allergens for it.');
  });

  it('19 a dish already in the cart is a quantity change, still re-checked by the server (no offer path)', () => {
    const cart = { items: [{ dish_id: 'D0130', dish_name: 'Veg Fried Rice', unit_price_inr: 150 }] };
    expect(findObservedDish([{ tool: 'view_cart', isError: false, data: cart }], 'D0130')).toMatchObject({ source: 'cart' });
  });
});
