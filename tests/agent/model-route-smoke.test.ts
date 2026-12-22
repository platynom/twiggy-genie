import assert from 'node:assert/strict';
import { afterEach, expect, it, vi } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { ModelCapacity } from '@/agent/model-capacity';
import { TwiggyMcpClient } from '@/agent/mcp-client';

const gemini = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
const groq = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
const allRoutes = [...gemini.map(model => ['gemini', model] as const), ...groq.map(model => ['groq', model] as const)];
const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', defaultBudget: 500 };
const loopback = process.env.TWIGGY_ROUTE_SMOKE_URL;
const modelStep = (tool: string, args: Record<string, unknown>) => ({ tool, args });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubProviders(
  plan: ReturnType<typeof modelStep>[],
  rejecting: Set<string> = new Set(),
  local?: string,
) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  vi.stubEnv('GEMINI_API_KEY', 'test-only-google');
  vi.stubEnv('GROQ_API_KEY', 'test-only-groq');
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(target instanceof Request ? target.url : String(target));
    if (local && url.origin === local) return original(target, init);
    const isGemini = url.hostname === 'generativelanguage.googleapis.com';
    if (!isGemini && url.hostname !== 'api.groq.com') throw new Error('Unexpected network destination');
    const body = JSON.parse(String(init?.body));
    const model = isGemini ? url.pathname.split('/').at(-1)?.split(':')[0] : body.model;
    calls.push(model);
    if (rejecting.has(model)) {
      return Response.json({ error: { message: 'Quota exhausted for requests per day', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
    }
    const step = plan.shift();
    assert(step, 'Unexpected provider request');
    const tools = isGemini ? body.tools[0].functionDeclarations : body.tools.map((entry: { function: unknown }) => entry.function);
    assert(tools.some((tool: { name: string }) => tool.name === step.tool));
    return isGemini
      ? Response.json({
        candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: step.tool, args: step.args } }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 },
      })
      : Response.json({
        id: 'chatcmpl-fixture', object: 'chat.completion', model, created: 1,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: {
          role: 'assistant', content: null, tool_calls: [{ id: 'call_fixture', type: 'function', function: {
            name: step.tool, arguments: JSON.stringify(step.args),
          } }],
        } }],
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
      });
  });
  return calls;
}

it.each(allRoutes)('serializes tools through the %s SDK for %s and refuses unapproved checkout', async (provider, model) => {
  vi.stubEnv('LLM_MODEL_ROUTES', provider + ':' + model);
  const calls = stubProviders([modelStep('place_order', { confirmation_id: 'fixture' })]);
  const result = await runAgentTurn({
    bearerToken: 'unit-test-placeholder', forceProvider: 'live', state: {}, history: [],
    profile, userMessage: 'Find lunch',
    modelCapacity: new ModelCapacity(),
  });
  expect(result).toMatchObject({ provider, model, gateBlocked: 'PREVIEW_NOT_SHOWN', toolCalls: 0 });
  expect(calls).toEqual([model]);
});

it.skipIf(!loopback)('chains six configured routes through a real local MCP preview, consent, and tracking', async () => {
  const url = new URL(loopback!);
  assert(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
    !url.username && !url.password, 'Set TWIGGY_ROUTE_SMOKE_URL to a loopback dev server.');
  const base = url.origin;
  const health = await (await fetch(base + '/api/health')).json();
  assert(health.ok && health.db === 'pglite' && health.dishes === 3000, 'Expected an isolated PGlite fixture server.');
  const response = await fetch(base + '/api/eval/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...profile, budget: 500 }),
  });
  assert(response.ok);
  const { token } = await response.json() as { token: string };
  vi.stubEnv('LLM_MODEL_ROUTES', allRoutes.map(([provider, model]) => provider + ':' + model).join(','));
  const calls = stubProviders([
    modelStep('search_restaurants', { query: 'Mysore Masala Dosa' }),
    modelStep('add_to_cart', { dish_id: 'D0001', quantity: 1 }),
    modelStep('preview_order', {}),
  ], new Set([...gemini, groq[0]]), base);
  const capacity = new ModelCapacity({ maxAttempts: 10 });
  const opts = { profile, bearerToken: token, baseUrl: base, history: [], forceProvider: 'live' as const, modelCapacity: capacity };
  const preview = await runAgentTurn({ ...opts, state: {}, userMessage: 'I would like Mysore Masala Dosa' });
  expect(preview.traces.map(t => [t.tool, t.isError])).toEqual([
    ['search_restaurants', false], ['add_to_cart', false], ['preview_order', false],
  ]);
  expect(preview.order).toBeUndefined();
  expect(preview.state.previewTotalInr).toBe(343);
  const order = await runAgentTurn({ ...opts, state: preview.state, userMessage: 'haan, order kar do na' });
  const orderId = (order.order as { order_id?: string } | undefined)?.order_id;
  assert(orderId);
  const mcp = new TwiggyMcpClient(token, base);
  try {
    expect((await mcp.callTool('track_order', { order_id: orderId })).isError).toBe(false);
    expect((await mcp.callTool('cancel_order', { order_id: orderId })).isError).toBe(false);
  } finally {
    await mcp.close();
  }
  expect(calls).toEqual([...gemini, groq[0], groq[1], groq[1], groq[1]]);
  expect(capacity.attempts).toBe(8);
  expect(capacity.usage().map(lane => [lane.model, lane.rejected429, lane.successes]))
    .toEqual([...gemini, groq[0]].map(model => [model, 1, 0]).concat([[groq[1], 0, 3]]));
}, 45_000);
