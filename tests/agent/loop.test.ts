import { afterEach, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';
import { runLiveLlmStep } from '@/agent/providers';
import { VAGUE_REQUEST_QUESTION } from '@/agent/request-guards';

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
  // "Order food" names nothing to order: answered by the deterministic one-question gate
  // (src/agent/request-guards.ts) before any model call.
  expect(first.reply).toBe(VAGUE_REQUEST_QUESTION);
  expect(decide).not.toHaveBeenCalled();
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

it('injects the stated cap into a live model tool call and asks once when the server rejects it', async () => {
  // Simulated live model output: it reads the menu, ignores the limit and tries to add two portions.
  // (A dish must come from a tool result in the same turn: src/agent/request-guards.ts.)
  vi.mocked(runLiveLlmStep)
    .mockResolvedValueOnce({ ...provider, toolCall: { tool: 'get_menu', args: { restaurant_id: 'R001' } } })
    .mockResolvedValueOnce({ ...provider, toolCall: { tool: 'add_to_cart', args: { dish_id: 'D0005', quantity: 2 } } });
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValueOnce({
    isError: false, rawText: '', durationMs: 0,
    data: { restaurant: { id: 'R001', name: 'Cafe', cuisines: ['South Indian'], is_open: true }, dishes: [{ id: 'D0005', name: 'Upma', price_inr: 260, is_available: true, allowed_for_you: true, blocked_reasons: [] }] },
  }).mockResolvedValue({
    isError: true,
    data: {
      error_code: 'BUDGET_EXCEEDED',
      message: "This change would make the order total ₹520, over the user's limit of ₹400. Nothing was changed.",
    },
    rawText: '', durationMs: 0,
  });
  const result = await runAgentTurn({
    ...base, userMessage: 'two upma please, keep it under 400', state: { previewConfirmationId: 'old', previewShownInPriorTurn: true },
  });
  expect(call.mock.calls.filter(([tool]) => tool === 'add_to_cart')).toEqual([['add_to_cart', { dish_id: 'D0005', quantity: 2, max_total_inr: 400 }]]);
  expect(call).toHaveBeenCalledTimes(2);
  expect(result.state.spendCapInr).toBe(400);
  expect(result.state.previewConfirmationId).toBeNull();
  expect(result.preview).toBeUndefined();
  expect(result.reply).toMatch(/₹400/);
  expect(result.clarifyingQuestions).toBe(1);
});

it('keeps an inherited cap on later turns and clears it after an order', async () => {
  vi.mocked(runLiveLlmStep).mockResolvedValueOnce({ ...provider, toolCall: { tool: 'preview_order', args: {} } });
  const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool').mockResolvedValue({
    isError: false,
    data: { confirmation_id: 'c1', total_inr: 343, items: [], safety_receipt: { requires_high_value_ack: false, warnings: [] } },
    rawText: '', durationMs: 0,
  });
  const turn = await runAgentTurn({ ...base, userMessage: 'preview it', state: { spendCapInr: 400 } });
  expect(call).toHaveBeenCalledWith('preview_order', { max_total_inr: 400 });
  expect(turn.state.spendCapInr).toBe(400);
});
