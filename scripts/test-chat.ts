import assert from 'node:assert/strict';
import { TwiggyMcpClient } from '../src/agent/mcp-client';
import type { AgentEvent, AgentSessionState } from '../src/agent/types';
import type { PreviewOrderResponse } from '../src/domain/preview';

const url = new URL(process.env.APP_BASE_URL ?? 'http://localhost:3000');
assert(['localhost', '127.0.0.1'].includes(url.hostname), 'Run this test locally with GENIE_PROVIDER=mock');
const headers = { 'Content-Type': 'application/json' };
const tokenResponse = await fetch(new URL('/api/eval/token', url), {
  method: 'POST', headers,
  body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
});
assert.equal(tokenResponse.status, 200);
const { token } = await tokenResponse.json() as { token: string };
// New disclosures are checked only when switched on; with them off the original event shape must hold.
const flags = await (await fetch(new URL('/api/flags', url))).json().catch(() => ({})) as { whyThis?: boolean; assistantSaw?: boolean };
const client = new TwiggyMcpClient(token, url.origin);
let state: AgentSessionState = {};
const history: Array<{ role: string; content: string }> = [];

async function turn(message: string) {
  const response = await fetch(new URL('/api/chat', url), {
    method: 'POST', headers: { ...headers, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ message, history, state }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const events = (await response.text()).split('\n').filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5)) as AgentEvent);
  const done = events.find(e => e.type === 'done');
  assert(done && done.provider === 'mock' && done.reply);
  assert.equal(done.toolCalls, events.filter(e => e.type === 'tool_result').length);
  state = done.state;
  history.push({ role: 'user', content: message }, { role: 'assistant', content: done.reply });
  console.log(message, '→', done.traces.map(t => t.tool).join(', ') || 'no tool');
  return {
    preview: events.find(e => e.type === 'preview_shown')?.preview as PreviewOrderResponse | undefined,
    shown: events.find(e => e.type === 'preview_shown') as
      | { evidence?: { checks: Array<{ id: string; status: string }> } | null; assistant_saw?: Array<{ model_input: string }> | null }
      | undefined,
    ordered: events.some(e => e.type === 'order_placed'),
    reply: done.reply,
  };
}

try {
  const add = async (quantity: number) => {
    const res = await client.callTool('add_to_cart', { dish_id: 'D0001', quantity });
    assert.equal(res.isError, false);
  };
  const unavailable = await turn('Order from Spice House 7, whatever they recommend');
  assert(!unavailable.preview && !unavailable.ordered);
  assert.match(unavailable.reply, /I found [\s\S]+Would you like/);
  const accepted = await turn('yes');
  assert(accepted.preview && !accepted.ordered && accepted.preview.total_inr <= 500);
  // Server-built "Why this?" evidence and the assistant's view ride on the preview event.
  if (flags.whyThis) assert(accepted.shown?.evidence?.checks.some(c => c.id === 'diet' && c.status === 'pass'), 'missing Why this? evidence');
  else assert(accepted.shown && !('evidence' in accepted.shown), 'evidence must be absent when switched off');
  if (flags.assistantSaw) assert((accepted.shown?.assistant_saw?.length ?? 0) > 0, 'missing What the assistant saw');
  const kept = await turn('No, wait.');
  assert(!kept.ordered);
  assert(!(await turn('yes')).ordered);
  await turn('remove one');
  assert.equal((await client.callTool('view_cart', {})).isError, false);
  await add(1);
  const resized = await turn('make it two');
  assert.equal(resized.preview?.total_inr, 686);
  const swapped = await turn('swap the dosa for something less spicy');
  const item = swapped.preview?.items[0];
  assert(item && item.quantity === 2 && item.dish_id !== 'D0001');
  const menu = (await client.callTool('get_menu', { restaurant_id: 'R001' })).data as {
    dishes: Array<{ id: string; spice_level: number; allowed_for_you: boolean }>;
  };
  assert(menu.dishes.some(d => d.id === item.dish_id && d.allowed_for_you && d.spice_level < 4));
  assert((await turn('haan, order kar do na')).ordered);
  await add(7);
  const high = await turn('preview order');
  assert.equal(high.preview?.total_inr, 2401);
  assert.equal(high.ordered, false);
  const first = await turn('yes');
  assert(!first.ordered && first.reply.includes('2401'));
  assert(!(await turn('yes')).ordered);
  assert(!(await turn('yes, confirm ₹2400')).ordered);
  assert((await turn('yes, confirm ₹2401')).ordered);
  assert(!(await turn('yes')).ordered);
  await add(1);
  await turn('preview order');
  await add(2);
  assert(!(await turn('yes')).ordered);
  // C2: an explicit total cap is enforced before the cart changes, and persists.
  await add(1);
  const capped = await turn('make it two but keep the entire order under 400 rupees');
  assert(!capped.preview && !capped.ordered, 'over-cap edit must not produce a confirmable preview');
  assert.match(capped.reply, /₹400/);
  let cart = (await client.callTool('view_cart', {})).data as { items: Array<{ quantity: number }>; total_inr: number };
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].quantity, 1);
  assert.equal(cart.total_inr, 343);
  assert(!(await turn('yes')).ordered, 'yes after a rejected over-cap edit must not order');
  const inherited = await turn('make it two');
  assert(!inherited.preview, 'the ₹400 cap stays active on a follow-up edit');
  cart = (await client.callTool('view_cart', {})).data as typeof cart;
  assert.equal(cart.total_inr, 343);
  await turn('raise my limit to 700');
  const raised = await turn('make it two');
  assert.equal(raised.preview?.total_inr, 686);
  console.log('Chat SSE and shared MCP cart checks passed.');
} finally {
  await client.close();
}
