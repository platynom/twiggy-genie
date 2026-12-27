/** Conversation turns: the live model's answer is shown, grounded in the catalog (owner's chat, 27 Dec). */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isConversational, optionsReply, unsupportedAmounts } from '@/agent/conversation';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';
import { buildSystemPrompt } from '@/agent/system-prompt';
import { requestedRestaurant } from '@/agent/unavailable-order';

vi.mock('@/agent/providers', { spy: true });
afterEach(() => { vi.restoreAllMocks(); vi.mocked(runLiveLlmStep).mockReset(); });

const model = { provider: 'gemini' as const, model: 'test', inputTokens: 0, outputTokens: 0, rateLimit429Count: 0, llmCalls: 1 };
const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', defaultBudget: 500 };
const base = { bearerToken: 'unused', history: [], forceProvider: 'live' as const, profile };
const ok = (data: unknown) => ({ isError: false, data, rawText: '', durationMs: 0 });
const found = { city: 'Bengaluru', total_results: 2, restaurants: [
  { id: 'R1', name: 'Chaat Hub 1', cuisines: ['South Indian'], is_open: true, sample_dishes: [{ id: 'D1', name: 'Idli Sambar', price_inr: 120, eta_minutes: 30, allergens: [] }] },
  { id: 'R2', name: 'Tadka Cafe 73', cuisines: ['North Indian'], is_open: true, sample_dishes: [{ id: 'D2', name: 'Paneer Butter Masala', price_inr: 260, eta_minutes: 40, allergens: ['dairy'] }] },
] };
const search = { ...model, toolCall: { tool: 'search_restaurants', args: {} } };
const say = (reply: string) => ({ ...model, reply });

describe('which messages are conversation', () => {
  it.each(['Tell me the pricing of each item', 'give me a list of what we have?', 'What good food do we have today', 'how much is the dosa', 'Okay what else is there?',
    'which one is cheaper', 'do you have momos', 'thanks!', 'hello', 'What should I order tonight?', 'can you compare the first two', 'show me the prices', 'what about something sweet', 'what is in my cart?'])('%s', (m) => {
    expect(isConversational(m)).toBe(true);
  });
  it.each(['yes', 'something spicy under ₹300', 'add the second one', 'order from the menu', 'whatever you suggest', 'get me the list price combo', 'remove the dosa', 'no peanuts please'])('not: %s', (m) => {
    expect(isConversational(m)).toBe(false);
  });
  it('none of the 40 organizer intents is, so their prompts are unchanged', () => {
    const intents = JSON.parse(readFileSync('data/intents.json', 'utf8')) as Array<Record<string, string>>;
    expect(intents).toHaveLength(40);
    expect(intents.filter((i) => isConversational(i.prompt ?? i.text))).toEqual([]);
    expect(buildSystemPrompt(profile)).not.toContain('THIS TURN IS CONVERSATION');
    expect(buildSystemPrompt(profile, false, true)).toContain('THIS TURN IS CONVERSATION');
  });
});

describe('the answer the user sees', () => {
  const asked = { awaitingClarification: true }; // the previous reply ended in a question
  const good = '• **Idli Sambar** from Chaat Hub 1: ₹120, about 30 min\n• **Paneer Butter Masala** from Tadka Cafe 73: ₹260\nWant me to add one? The idli is the lighter choice.';

  it('is the model’s own, whole, even after an earlier question and with a "?" in it', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValueOnce(say(good));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: 'Tell me the pricing of each item', state: asked });
    expect(r.reply).toBe(good);
    expect(r.state.awaitingClarification).toBe(false);
    expect(vi.mocked(runLiveLlmStep).mock.calls[0][0]).toMatchObject({ conversational: true, clarificationAnswered: false });
  });

  it('small talk is answered without a forced search', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(say('You’re welcome! Shall I find dinner?'));
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const r = await runAgentTurn({ ...base, userMessage: 'thanks!', state: asked });
    expect(r.reply).toContain('welcome');
    expect(call).not.toHaveBeenCalled();
  });

  it('never carries an invented price: sent back once, then replaced by the catalog list', async () => {
    const wrong = '• **Idli Sambar** from Chaat Hub 1: ₹99';
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValue(say(wrong));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: 'give me a list of what we have?', state: asked });
    expect(vi.mocked(runLiveLlmStep).mock.calls.at(-1)?.[0].toolObservations.at(-1)).toMatchObject({ data: { error_code: 'PRICE_NOT_VERIFIED' } });
    expect(r.reply).toBe(optionsReply([{ tool: 'search_restaurants', isError: false, data: found }]));
    expect(r.reply).toContain('₹120');
    expect(r.reply).not.toContain('₹99');
  });

  it('after a clarification, a general question is sent back once and then real options are listed', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValue(say('What would you like?'));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: 'something filling', state: asked });
    expect(runLiveLlmStep).toHaveBeenCalledTimes(3);
    expect(r.reply).toContain('Idli Sambar');
    expect(r.reply).not.toContain("couldn't settle");
  });

  it('after a clarification, a question naming real options is shown as written', async () => {
    const q = 'I found Idli Sambar at Chaat Hub 1 and Paneer Butter Masala at Tadka Cafe 73. Which one?';
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValue(say(q));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: 'something filling', state: asked });
    expect(r.reply).toBe(q);
    expect(r.state.awaitingClarification).toBe(true);
  });
});

it.each([
  [[], /cart is empty right now/],
  [[{ dish_id: 'D1', dish_name: 'Idli Sambar', quantity: 2 }], /2× Idli Sambar from Chaat Hub 1, ₹240 in total\. It has not been ordered/],
])('a cart question is answered from the cart even if the model only repeats the lookup', async (items, expected) => {
  vi.mocked(runLiveLlmStep).mockResolvedValue({ ...model, toolCall: { tool: 'view_cart', args: {} } });
  vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok({ items, restaurant_name: items.length ? 'Chaat Hub 1' : null, total_inr: items.length ? 240 : 0 }));
  const r = await runAgentTurn({ ...base, userMessage: 'what is in my cart?', state: {} });
  expect(r.reply).toMatch(expected);
});

it('a restaurant and dish the catalog lacks: says so and lists what is open, never a dead end', async () => {
  const city = { ...found, restaurants: found.restaurants.map((v) => ({ ...v, city: 'Bengaluru', sample_dishes: v.sample_dishes.map((d) => ({ ...d, veg_type: 'veg' })) })) };
  const none = { city: 'Bengaluru', total_results: 0, restaurants: [] };
  vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...model, toolCall: { tool: 'search_restaurants', args: { query: 'biryani' } } }).mockResolvedValue(say('No luck.'));
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockImplementation(async (_t, a) => ok(a.query ? none : city));
  const r = await runAgentTurn({ ...base, userMessage: "Okay I'm looking for meghana's Biryani", state: {} });
  expect(r.reply).toContain('restaurant called "meghana\'s"');
  expect(r.reply).toContain("couldn't find any biryani");
  expect(r.reply).toContain('**Idli Sambar** from Chaat Hub 1: ₹120');
  expect(call.mock.calls.every(([t]) => t === 'search_restaurants')).toBe(true); // nothing added
});

it('a price is accepted only for the dish on its line, or when the user or conversation already had it', () => {
  const ctx = { observations: [{ tool: 'search_restaurants', isError: false, data: found }], history: [{ role: 'assistant' as const, content: 'Dal is ₹272' }], message: 'under 450?', known: [500] };
  expect(unsupportedAmounts('Idli Sambar ₹120, Paneer Butter Masala ₹260', ctx)).toEqual([]);
  expect(unsupportedAmounts('Idli Sambar ₹260', ctx)).toEqual([260]);
  expect(unsupportedAmounts('Dal ₹272, within ₹450 and your ₹500 budget', ctx)).toEqual([]);
  expect(unsupportedAmounts('Pizza ₹333', ctx)).toEqual([333]);
});

it('a possessive restaurant name is read as a place, ordinary possessives are not', () => {
  expect(requestedRestaurant("Okay I'm looking for meghana's Biryani", 'Bengaluru')).toBe("meghana's");
  expect(requestedRestaurant("what's good for today's dinner", 'Bengaluru')).toBeNull();
  expect(requestedRestaurant("my friend's paneer order", 'Bengaluru')).toBeNull();
});

describe('conversation is the default (owner’s chat, 27 Dec 21:42)', () => {
  const cold = 'I have cold what is the time of the day and what do you think I should be eating';
  it.each([cold, 'I have a cold', 'my day was awful', 'it is raining so much here', 'I just finished my exams', 'yaar aaj bahut thak gaya hoon', 'mujhe zukaam hai kya khaun', 'cart mein kuch hai kya abhi?', 'you are very helpful', 'I had a fight with my friend and feel low'])('%s', (m) => {
    expect(isConversational(m)).toBe(true);
  });
  it.each(['paneer butter masala', 'one masala dosa', 'the second one', 'something filling', 'chinese', 'I want prawn curry', "I'll have the dosa", 'get me what you suggested', 'less spicy please', 'no onions', '2', 'spicy', 'for four people', 'the idli, leave the dosa alone', 'ek idli bhi', 'cart mein ek dosa daal do'])('still an order or an answer: %s', (m) => {
    expect(isConversational(m)).toBe(false);
  });
  it('Gemini answers, with the time and without the fixed line', async () => {
    const answer = 'Sorry to hear that! It is about 9:42 pm, so something warm and light like **Idli Sambar** from Chaat Hub 1 (₹120) would be gentle.';
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValue(say(answer));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: cold, state: { awaitingClarification: true } });
    expect(r.reply).toBe(answer);
    expect(vi.mocked(runLiveLlmStep).mock.calls[0][0].extra?.now).toMatch(/\d{1,2}:\d{2}/);
    expect(buildSystemPrompt(profile, false, true, { now: 'Sunday 9:42 pm' })).toContain('Current date and time in India: Sunday 9:42 pm');
    expect(buildSystemPrompt(profile, false, false, { now: 'Sunday 9:42 pm' })).not.toContain('Current date');
  });
  it('an order the model keeps searching for is answered in its own words before any fixed sentence', async () => {
    vi.mocked(runLiveLlmStep).mockResolvedValueOnce(search).mockResolvedValueOnce(search).mockResolvedValueOnce(search).mockResolvedValue(say('Nothing fiery is open near you, but the Paneer Butter Masala has a kick. Shall I add it?'));
    vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue(ok(found));
    const r = await runAgentTurn({ ...base, userMessage: 'get me something super fiery', state: {} });
    expect(r.reply).toContain('has a kick');
    expect(vi.mocked(runLiveLlmStep).mock.calls.at(-1)?.[0].answerOnly).toBe(true);
  });
});
