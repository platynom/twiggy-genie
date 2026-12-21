import { afterEach, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';

vi.mock('@/agent/providers', { spy: true });

const profile = { diet: 'veg', allergens: [], city: 'Bengaluru', defaultBudget: 500 };
const provider = {
  provider: 'gemini' as const, model: 'test', inputTokens: 0, outputTokens: 0,
  rateLimit429Count: 0, llmCalls: 1,
};
const base = { bearerToken: 'unused', profile, history: [], forceProvider: 'live' as const };

afterEach(() => vi.restoreAllMocks());

it('asks one question and searches if the live model tries to ask again after an answer', async () => {
  const decide = vi.mocked(runLiveLlmStep);
  decide
    .mockResolvedValueOnce({ ...provider, reply: 'What dish would you like? Which restaurant?' })
    .mockResolvedValueOnce({ ...provider, reply: 'Which restaurant would you like?' })
    .mockResolvedValueOnce({ ...provider, reply: 'Which menu should I open?' });
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue({
    isError: false, data: { total_results: 0 }, rawText: '', durationMs: 0,
  });

  const first = await runAgentTurn({ ...base, userMessage: 'Order food', state: {} });
  expect(first.reply).toBe('What dish would you like?');
  expect(first.clarifyingQuestions).toBe(1);
  expect(first.state.awaitingClarification).toBe(true);
  expect(call).not.toHaveBeenCalled();

  const second = await runAgentTurn({
    ...base,
    history: [{ role: 'user', content: 'Order food' }, { role: 'assistant', content: first.reply }],
    userMessage: 'Veg biryani',
    state: first.state,
  });
  expect(decide.mock.calls[1][0].clarificationAnswered).toBe(true);
  expect(call).toHaveBeenCalledExactlyOnceWith('search_restaurants', {});
  expect(second.reply).not.toContain('?');
  expect(second.clarifyingQuestions).toBe(0);
  expect(second.state.awaitingClarification).toBe(false);
});

it('allows a preview confirmation after a clarification', async () => {
  vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...provider, toolCall: { tool: 'preview_order', args: {} } })
    .mockResolvedValueOnce({ ...provider, reply: 'Your total is 400 rupees. Confirm the order?' });
  vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue({
    isError: false, data: { total_inr: 400, confirmation_id: 'preview-id' }, rawText: '', durationMs: 0,
  });
  const result = await runAgentTurn({
    ...base, userMessage: 'The biryani in my cart', state: { awaitingClarification: true },
  });
  expect(result.clarifyingQuestions).toBe(0);
  expect(result.reply).toContain('Confirm the order?');
  expect(result.state.previewShownInPriorTurn).toBe(true);
});
