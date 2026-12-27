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
    'which one is cheaper', 'do you have momos', 'thanks!', 'hello', 'What should I order tonight?', 'can you compare the first two', 'show me the prices'])('%s', (m) => {
    expect(isConversational(m)).toBe(true);
  });
  it.each(['yes', 'something spicy under ₹300', 'add the second one', 'order from the menu', 'whatever you suggest', 'what about a paneer roll', 'get me the list price combo', 'remove the dosa', 'no peanuts please'])('not: %s', (m) => {
    expect(isConversational(m)).toBe(false);
  });
  it('none of the 40 organizer intents is, so their prompts are unchanged', () => {
    const intents = JSON.parse(readFileSync('data/intents.json', 'utf8')) as Array<Record<string, string>>;
    expect(intents).toHaveLength(40);
    expect(intents.filter((i) => isConversational(i.prompt ?? i.text))).toEqual([]);
    expect(buildSystemPrompt(profile)).not.toContain('SMALL TALK');
    expect(buildSystemPrompt(profile, false, true)).toContain('SMALL TALK');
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
