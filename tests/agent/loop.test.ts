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
    .mockResolvedValueOnce({ ...provider, toolCall: { tool: 'preview_order', args: {} } });
  vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue({
    isError: false, data: {
      total_inr: 400, confirmation_id: 'preview-id', subtotal_inr: 400, restaurant_name: 'Cafe',
      items: [{ dish_name: 'Biryani', quantity: 1, line_total_inr: 400 }], eta_minutes: 22,
      safety_receipt: { warnings: [], requires_high_value_ack: false },
    }, rawText: '', durationMs: 0,
  });
  const result = await runAgentTurn({
    ...base, userMessage: 'The biryani in my cart', state: { awaitingClarification: true },
  });
  expect(result.clarifyingQuestions).toBe(0);
  expect(result.reply).toContain('Biryani');
  expect(result.reply).toContain('₹400');
  expect(result.state.previewShownInPriorTurn).toBe(true);
});

it('uses the shown ID only after a second confirmation at the right amount', async () => {
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue({
    isError: false, data: { order_id: 'ord-1', restaurant_name: 'Cafe', total_inr: 2401, eta_minutes: 30 },
    rawText: '', durationMs: 0,
  });
  const first = await runAgentTurn({ ...base, userMessage: 'yes', state: {
    previewConfirmationId: 'shown', previewShownInPriorTurn: true,
    previewRequiresHighValueAck: true, previewTotalInr: 2401,
  } });
  expect(first.gateBlocked).toBe('HIGH_VALUE_RECONFIRM_REQUIRED');
  const wrong = await runAgentTurn({ ...base, userMessage: 'yes, confirm ₹2400', state: first.state });
  expect(wrong.order).toBeUndefined();
  expect(call).not.toHaveBeenCalled();
  const confirmed = await runAgentTurn({ ...base, userMessage: 'yes, confirm ₹2,401', state: wrong.state });
  expect(confirmed.reply).toContain('ord-1');
  expect(call).toHaveBeenCalledExactlyOnceWith('place_order', { confirmation_id: 'shown', high_value_ack: true });
  expect(confirmed.state.previewShownInPriorTurn).toBe(false);
});
