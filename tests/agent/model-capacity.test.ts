import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelCapacity, type ModelCooldown } from '@/agent/model-capacity';
import { getConfiguredModelRoutes, getGeminiFallbackModel, getGeminiModel } from '@/agent/llm-keys';
import { generateLive } from '@/agent/providers';
import { runAgentTurn } from '@/agent/loop';
import { TwiggyMcpClient } from '@/agent/mcp-client';

vi.mock('ai', async importOriginal => ({
  ...await importOriginal<typeof import('ai')>(),
  generateText: vi.fn(),
}));

const primary = { provider: 'gemini', model: 'gemini-3.5-flash-lite' } as const;
const secondary = { provider: 'gemini', model: 'gemini-3.1-flash-lite' } as const;
const ok = { usage: { inputTokens: 40, outputTokens: 5 } };
const minute = Object.assign(new Error('429'), {
  statusCode: 429, responseHeaders: { 'retry-after': '7' },
});
const daily = Object.assign(new Error('429'), {
  statusCode: 429, responseBody: '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}',
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('model attempt budget and routing', () => {
  it('blocks checkout when the alternate model tries to place without consent', async () => {
    const { generateText } = await import('ai');
    const generate = vi.mocked(generateText);
    vi.stubEnv('GEMINI_API_KEY', 'unit-test-placeholder');
    vi.stubEnv('GEMINI_MODEL', primary.model);
    vi.stubEnv('GEMINI_FALLBACK_MODEL', secondary.model);
    vi.stubEnv('GROQ_API_KEY', '');
    generate.mockRejectedValueOnce(daily).mockResolvedValueOnce({
      ...ok, toolCalls: [{ toolName: 'place_order', input: { confirmation_id: 'unshown' } }],
    } as Awaited<ReturnType<typeof generateText>>);
    const call = vi.spyOn(TwiggyMcpClient.prototype, 'callTool');
    const turn = await runAgentTurn({
      bearerToken: 'unit-test-placeholder', history: [], state: {}, forceProvider: 'live',
      userMessage: 'Find a meal for me',
      profile: { diet: 'veg', allergens: [], city: 'Bengaluru', defaultBudget: 500 },
      modelCapacity: new ModelCapacity(),
    });
    expect(turn.model).toBe(secondary.model);
    expect(turn.gateBlocked).toBe('PREVIEW_NOT_SHOWN');
    expect(turn.llmCalls).toBe(2);
    expect(call).not.toHaveBeenCalled();
  });

  it('counts the rejection and stops before sending a fallback past the cap', async () => {
    const capacity = new ModelCapacity({ maxAttempts: 1 });
    const call = vi.fn().mockRejectedValue(daily);
    await expect(capacity.generate([primary, secondary], call)).rejects.toThrow('MAX_MODEL_REQUESTS');
    expect(call).toHaveBeenCalledTimes(1);
    expect(capacity.usage()).toEqual([expect.objectContaining({
      ...primary, attempts: 1, successes: 0, retries: 0, rejected429: 1,
    })]);
  });

  it('skips an exhausted primary across warm turns and counts a different model separately', async () => {
    const cooldowns = new Map<string, ModelCooldown>();
    const call = vi.fn().mockRejectedValueOnce(daily).mockResolvedValue(ok);
    await expect(new ModelCapacity({ cooldowns }).generate([primary, secondary], call))
      .resolves.toMatchObject({ route: secondary });
    const next = new ModelCapacity({ cooldowns });
    await next.generate([primary, secondary], call);
    expect(call.mock.calls.map(([route]) => route.model))
      .toEqual([primary.model, secondary.model, secondary.model]);
    expect(next.usage()[0]).toMatchObject({ attempts: 1, successes: 1, fallbackAttempts: 1, inputTokens: 40 });
  });

  it('stops after one daily rejection even when eval retries are enabled', async () => {
    const capacity = new ModelCapacity({ maxRetryWaitMs: 60_000 });
    const call = vi.fn().mockRejectedValue(daily);
    await expect(capacity.generate([primary], call)).rejects.toThrow('429 MODEL_DAILY_QUOTA');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('paces each request and honors Retry-After with one bounded retry', async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    const capacity = new ModelCapacity({ minSpacingMs: 5_000, maxRetryWaitMs: 10_000 });
    const call = vi.fn(async () => {
      starts.push(Date.now());
      if (starts.length === 2) throw minute;
      return ok;
    });
    const run = (async () => {
      await capacity.generate([primary], call);
      await capacity.generate([primary], call);
    })();
    await vi.runAllTimersAsync();
    await run;
    expect(starts.map(t => t - starts[0])).toEqual([0, 5000, 12000]);
    expect(capacity.usage()[0]).toMatchObject({ attempts: 3, successes: 2, rejected429: 1, retries: 1 });
  });

  it('stops on a second rejection and omits raw errors from the report path', async () => {
    vi.useFakeTimers();
    const error = Object.assign(new Error('example raw provider payload'), minute);
    const call = vi.fn().mockRejectedValue(error);
    const capacity = new ModelCapacity({ maxRetryWaitMs: 10_000 });
    const assertion = expect(capacity.generate([primary], call)).rejects.toThrow('429 MODEL_RATE_LIMIT');
    await vi.runAllTimersAsync();
    await assertion;
    expect(call).toHaveBeenCalledTimes(2);
    expect(capacity.usage()[0]).toMatchObject({ attempts: 2, successes: 0, retries: 1, rejected429: 2 });
  });

  it('shares the total cap across separate task calls and respects the turn deadline', async () => {
    const capacity = new ModelCapacity({ maxAttempts: 1 });
    const call = vi.fn().mockResolvedValue(ok);
    await capacity.generate([primary], call);
    await expect(capacity.generate([primary], call)).rejects.toThrow('MAX_MODEL_REQUESTS');
    await expect(new ModelCapacity().generate([primary], call, Date.now())).rejects.toThrow('MODEL_DEADLINE');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('orders and deduplicates explicit routes without giving eval access to the production list', () => {
    vi.stubEnv('GEMINI_API_KEY', 'placeholder');
    vi.stubEnv('GROQ_API_KEY', 'placeholder');
    vi.stubEnv('GEMINI_API_KEY_EVAL', 'placeholder');
    vi.stubEnv('GROQ_API_KEY_EVAL', '');
    vi.stubEnv('LLM_MODEL_ROUTES', 'groq:openai/gpt-oss-120b, gemini:gemini-3.1-flash-lite, groq:openai/gpt-oss-120b');
    vi.stubEnv('LLM_MODEL_ROUTES_EVAL', 'groq:openai/gpt-oss-120b, gemini:gemini-3.5-flash-lite');
    expect(getConfiguredModelRoutes('prod')).toEqual([
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      secondary,
    ]);
    expect(getConfiguredModelRoutes('eval')).toEqual([primary]);
    vi.stubEnv('LLM_MODEL_ROUTES_EVAL', 'unsupported:some-model');
    expect(() => getConfiguredModelRoutes('eval')).toThrow('INVALID_LLM_MODEL_ROUTES');
  });

  it('keeps the fallback opt-in and independently scoped', () => {
    vi.stubEnv('GEMINI_MODEL_EVAL', 'eval-model');
    vi.stubEnv('GEMINI_FALLBACK_MODEL', secondary.model);
    vi.stubEnv('GEMINI_FALLBACK_MODEL_EVAL', '');
    expect(getGeminiModel('eval')).toBe('eval-model');
    expect(getGeminiFallbackModel('prod')).toBe(secondary.model);
    expect(getGeminiFallbackModel('eval')).toBeUndefined();
  });

  it('wires both eval models through the real adapter with SDK retries disabled', async () => {
    const { generateText } = await import('ai');
    const generate = vi.mocked(generateText);
    vi.stubEnv('GEMINI_API_KEY_EVAL', 'unit-test-placeholder');
    vi.stubEnv('GEMINI_MODEL_EVAL', primary.model);
    vi.stubEnv('GEMINI_FALLBACK_MODEL_EVAL', secondary.model);
    vi.stubEnv('GROQ_API_KEY_EVAL', '');
    generate.mockRejectedValueOnce(daily).mockResolvedValueOnce(ok as Awaited<ReturnType<typeof generateText>>);
    const capacity = new ModelCapacity();
    const res = await generateLive({ scope: 'eval', capacity, system: 'test', prompt: 'test', tools: {} });
    expect(res.route).toEqual(secondary);
    expect(generate).toHaveBeenCalledTimes(2);
    for (const [options] of generate.mock.calls) expect(options.maxRetries).toBe(0);
    expect(capacity.usage().map(line => line.attempts)).toEqual([1, 1]);
  });
});
