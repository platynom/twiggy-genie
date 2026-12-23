/**
 * What: Acceptance check for cross-client cart continuity against a running server.
 * Why: Proves one server cart is shared by the web session, Genie and two independent MCP
 *      clients, that a remote edit invalidates an earlier preview, that other accounts are
 *      untouched, and that a revoked token stops working. Throwaway users only.
 * Run: BASE_URL=http://localhost:3000 npx tsx scripts/test-continuity.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const H = { 'Content-Type': 'application/json', Origin: BASE_URL };

type ToolOut = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> };

async function mcp(token: string, name: string) {
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  return {
    call: async (tool: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name: tool, arguments: args })) as ToolOut,
    close: () => client.close(),
  };
}

function errorCode(out: ToolOut): string | undefined {
  const s = out.structuredContent as { error_code?: string } | undefined;
  if (s?.error_code) return s.error_code;
  try { return (JSON.parse(out.content?.[0]?.text ?? '{}') as { error_code?: string }).error_code; } catch { return undefined; }
}

async function chat(cookie: string, message: string, state: Record<string, unknown>) {
  const res = await fetch(`${BASE_URL}/api/chat`, {
    method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ message, history: [], state }),
  });
  assert.equal(res.status, 200, `chat HTTP ${res.status}`);
  const events = (await res.text()).split('\n\n').filter((c) => c.startsWith('data:'))
    .map((c) => JSON.parse(c.slice(5).trim()) as Record<string, unknown>);
  const done = events.find((e) => e.type === 'done') as { state: Record<string, unknown>; provider: string } | undefined;
  assert.ok(done, 'chat produced no done event');
  assert.equal(done.provider, 'mock', 'continuity check must not call a live model');
  return {
    state: done.state,
    preview: events.find((e) => e.type === 'preview_shown')?.preview as { total_inr: number } | undefined,
    ordered: events.some((e) => e.type === 'order_placed'),
  };
}

async function webCart(cookie: string, etag?: string) {
  const res = await fetch(`${BASE_URL}/api/cart`, { headers: { Cookie: cookie, ...(etag ? { 'If-None-Match': etag } : {}) } });
  return { status: res.status, etag: res.headers.get('etag') ?? undefined, body: res.status === 200 ? await res.json() : null };
}

async function main() {
  const tag = crypto.randomBytes(4).toString('hex');
  const signup = await fetch(`${BASE_URL}/api/auth/signup`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email: `cont-${tag}@example.test`, password: crypto.randomBytes(12).toString('hex'),
      name: 'Continuity Check', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }),
  });
  assert.ok(signup.status === 200 || signup.status === 201, `signup HTTP ${signup.status}`);
  const cookie = (signup.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookie.includes('='), 'no session cookie');

  const minted = await fetch(`${BASE_URL}/api/tokens`, { method: 'POST', headers: { ...H, Cookie: cookie }, body: '{"label":"continuity"}' });
  assert.ok(minted.ok, `mint HTTP ${minted.status}`);
  const { token, id: tokenId } = (await minted.json()) as { token: string; id: string };

  const start = await webCart(cookie);
  assert.equal(start.body.items.length, 0);

  // 1. Assistant A adds one dosa; the web page's next conditional read sees it.
  const a = await mcp(token, 'assistant-a');
  const b = await mcp(token, 'assistant-b');
  const t0 = Date.now();
  const added = await a.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  assert.ok(!added.isError, 'add_to_cart failed');
  const seen = await webCart(cookie, start.etag);
  const latency = Date.now() - t0;
  assert.equal(seen.status, 200);
  assert.equal(seen.body.total_inr, 343);
  assert.ok(latency < 6000, `web saw the change after ${latency} ms`);
  assert.equal((await webCart(cookie, seen.etag)).status, 304, 'unchanged cart should be 304');
  console.log(`[OK] web session saw assistant A's ₹343 cart (${latency} ms incl. one poll; UI polls every 4.5 s)`);

  // 2. Genie on the web: "make it two" -> 686, visible to assistant B.
  const resized = await chat(cookie, 'make it two', {});
  assert.equal(resized.ordered, false);
  const bView = await b.call('view_cart');
  assert.equal((bView.structuredContent as { total_inr: number }).total_inr, 686);
  console.log('[OK] Genie "make it two" -> ₹686, visible through assistant B view_cart');

  // 3. A preview from B is invalidated by a change from A.
  const preview = await b.call('preview_order');
  const confirmationId = (preview.structuredContent as { confirmation_id: string }).confirmation_id;
  assert.ok(confirmationId);
  await a.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const stale = await b.call('place_order', { confirmation_id: confirmationId });
  assert.ok(stale.isError, 'stale confirmation must not place an order');
  console.log(`[OK] remote edit invalidated B's preview (${errorCode(stale) ?? 'error'})`);

  // 4. A web preview + "yes" after a remote change does not order.
  const webPreview = await chat(cookie, 'preview my order', {});
  assert.ok(webPreview.preview, 'web preview not shown');
  await a.call('add_to_cart', { dish_id: 'D0001', quantity: 2 });
  const yes = await chat(cookie, 'yes', webPreview.state);
  assert.equal(yes.ordered, false, 'a "yes" against an outdated web preview must not order');
  const orders = (await (await fetch(`${BASE_URL}/api/orders`, { headers: { Cookie: cookie } })).json()) as { orders: unknown[] };
  assert.equal(orders.orders.length, 0);
  console.log('[OK] stale web approval after a remote change placed no order');

  // 5. Another account is untouched.
  const other = (await (await fetch(`${BASE_URL}/api/eval/token`, { method: 'POST', headers: H, body: '{"diet":"veg"}' })).json()) as { token: string };
  const c = await mcp(other.token, 'other-account');
  assert.equal(((await c.call('view_cart')).structuredContent as { items: unknown[] }).items.length, 0);
  await c.close();
  console.log('[OK] a separate account sees an empty cart');

  // 6. Revocation: the token stops working for both clients.
  const revoked = await fetch(`${BASE_URL}/api/tokens/${tokenId}`, { method: 'DELETE', headers: { ...H, Cookie: cookie } });
  assert.ok(revoked.ok, `revoke HTTP ${revoked.status}`);
  const raw = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(raw.status, 401);
  assert.equal((await webCart(cookie)).status, 200, 'web session continues after token revocation');
  console.log('[OK] revoked token -> 401; web session unaffected');

  await a.close().catch(() => undefined);
  await b.close().catch(() => undefined);
  console.log('Continuity: PASS');
}

main().catch((err) => {
  console.error('Continuity: FAIL', err instanceof Error ? err.message : err);
  process.exit(1);
});
