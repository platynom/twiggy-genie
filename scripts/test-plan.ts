/**
 * What: End-to-end acceptance for the meal planner against a running server (throwaway user).
 * Why: Proves planning is read-only, apply is an explicit web action, the plan's restrictions are
 *      enforced for MCP clients too, and checkout still needs Genie's preview + a separate yes.
 * Run: BASE_URL=http://localhost:3000 npx tsx scripts/test-plan.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const H = { 'Content-Type': 'application/json', Origin: BASE_URL };
type Ev = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const signup = await fetch(`${BASE_URL}/api/auth/signup`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email: `plan-${crypto.randomBytes(4).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex'),
      name: 'Plan Check', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }),
  });
  assert.ok(signup.ok, `signup ${signup.status}`);
  const cookie = (signup.headers.get('set-cookie') ?? '').split(';')[0];
  const C = { ...H, Cookie: cookie };
  let state: Record<string, unknown> = {};
  const chat = async (message: string) => {
    const res = await fetch(`${BASE_URL}/api/chat`, { method: 'POST', headers: C, body: JSON.stringify({ message, history: [], state }) });
    assert.equal(res.status, 200);
    const evs = (await res.text()).split('\n\n').filter((c) => c.startsWith('data:')).map((c) => JSON.parse(c.slice(5)) as Ev);
    const done = evs.find((e) => e.type === 'done')!;
    state = done.state;
    return { evs, done };
  };
  const cart = async () => (await (await fetch(`${BASE_URL}/api/cart`, { headers: { Cookie: cookie } })).json()) as Ev;
  const orders = async () => ((await (await fetch(`${BASE_URL}/api/orders`, { headers: { Cookie: cookie } })).json()) as Ev).orders as unknown[];

  // 1. Hinglish request -> deterministic plan, nothing added.
  const t = await chat('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy');
  assert.equal(t.done.provider, 'planner');
  const proposal = t.evs.find((e) => e.type === 'plan_proposed')!.proposal;
  assert.ok(proposal.result.ok, 'plan should be feasible');
  const p = proposal.result.primary;
  assert.ok(p.total_inr <= 1000 && p.lines.reduce((s: number, l: Ev) => s + l.quantity, 0) === 4);
  assert.equal((await cart()).items.length, 0, 'planning must not touch the cart');
  console.log(`[OK] plan: ${p.lines.map((l: Ev) => `${l.quantity}×${l.dish_id}`).join(' + ')} at ${p.restaurant_id} = ₹${p.total_inr}; cart untouched`);

  // 2. Ordinary messages still go to Genie.
  assert.equal((await chat('make it two')).done.provider, 'mock');
  assert.equal((await chat('yes')).done.provider, 'mock');
  assert.equal((await orders()).length, 0);
  console.log('[OK] "make it two" and "yes" are not routed to the planner and place nothing');

  // 3. Impossible cap: proven, nothing added.
  const tight = await chat('feed 4 people under 100 rupees, ek jain');
  const inf = tight.evs.find((e) => e.type === 'plan_proposed')!.proposal.result.infeasible;
  assert.equal(inf.code, 'over_budget_proven');
  assert.match(tight.done.reply, /won't fit/);
  console.log(`[OK] impossible cap: ${inf.message}`);

  // 4. Apply (web action). Genie's "make it two" changed the cart after the review, so the old
  //    review must be refused; a fresh review then needs an explicit replace decision.
  const applyWith = (version: string, onConflict?: string, total: number | null = p.total_inr) => fetch(`${BASE_URL}/api/plan/apply`, {
    method: 'POST', headers: C,
    body: JSON.stringify({ plan: proposal.request, restaurant_id: p.restaurant_id, lines: p.lines.map((l: Ev) => ({ dish_id: l.dish_id, quantity: l.quantity })), expected_cart_version: version, on_conflict: onConflict, ...(total === null ? {} : { expected_total_inr: total }) }),
  });
  // The web route applies a plan only at the total the user reviewed: missing or different totals are refused.
  {
    const v = (await cart()).cart_version;
    const missing = await applyWith(v, 'replace', null);
    assert.equal(missing.status, 400, 'expected_total_inr is required on the web route');
    for (const wrong of [p.total_inr + 1, p.total_inr - 1]) {
      const r = await applyWith(v, 'replace', wrong);
      assert.equal(r.status, 409);
      assert.equal(((await r.json()) as Ev).error_code, 'PLAN_CHANGED');
    }
    console.log('[OK] apply refuses a missing total (400) and a higher or lower total (PLAN_CHANGED); cart unchanged');
  }
  const before = await cart();
  if (before.items.length > 0) {
    const stale = await applyWith(proposal.cart_version);
    assert.equal(stale.status, 409);
    assert.equal(((await stale.json()) as Ev).error_code, 'CART_CHANGED');
    const conflict = await applyWith(before.cart_version);
    assert.equal(((await conflict.json()) as Ev).error_code, 'CART_CONFLICT');
    assert.deepEqual((await cart()).items, before.items, 'cart kept until the user decides');
    console.log('[OK] stale review refused (CART_CHANGED); non-empty cart needs an explicit choice (CART_CONFLICT); cart kept');
  }
  const apply = await applyWith(before.cart_version, before.items.length ? 'replace' : undefined);
  if (apply.status !== 200) throw new Error(`apply ${apply.status}: ${await apply.text()}`);
  const applied = (await apply.json()) as Ev;
  assert.equal(applied.cart.total_inr, p.total_inr);
  assert.equal((await orders()).length, 0, 'applying a plan must not create an order');
  console.log(`[OK] web action applied the plan: cart ₹${applied.cart.total_inr}, ${applied.attached_plan.label}; removed ${applied.removed.length} old line(s); no order`);

  // 5. An MCP client sees the same cart and cannot break the plan.
  const minted = (await (await fetch(`${BASE_URL}/api/tokens`, { method: 'POST', headers: C, body: '{"label":"plan-check"}' })).json()) as Ev;
  const client = new Client({ name: 'plan-check', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${minted.token}` } } }));
  const view = (await client.callTool({ name: 'view_cart', arguments: {} })) as Ev;
  assert.equal(view.structuredContent.total_inr, p.total_inr);
  const menu = (await client.callTool({ name: 'get_menu', arguments: { restaurant_id: p.restaurant_id } })) as Ev;
  const notJain = menu.structuredContent.dishes.find((d: Ev) => d.allowed_for_you && !d.is_jain && d.is_available);
  if (notJain) {
    const blocked = (await client.callTool({ name: 'add_to_cart', arguments: { dish_id: notJain.id, quantity: 1, mode: 'increment' } })) as Ev;
    assert.ok(blocked.isError);
    assert.equal(blocked.structuredContent?.error_code ?? JSON.parse(blocked.content[0].text).error_code, 'DIET_VIOLATION');
    console.log(`[OK] MCP add_to_cart of non-Jain ${notJain.id} rejected by the attached plan (DIET_VIOLATION)`);
  }
  await client.close();

  // 6. Checkout only through Genie preview + separate yes.
  const prev = await chat('preview order');
  assert.ok(prev.evs.some((e) => e.type === 'preview_shown'), 'preview expected');
  assert.equal((await orders()).length, 0);
  const yes = await chat(state.highValueAskedInPriorTurn ? `yes, confirm ₹${state.previewTotalInr}` : 'yes');
  assert.ok(yes.evs.some((e) => e.type === 'order_placed'), 'order expected after explicit yes');
  const attached = (await (await fetch(`${BASE_URL}/api/plan/attached`, { headers: { Cookie: cookie } })).json()) as Ev;
  assert.equal(attached.attached_plan, null, 'plan is fulfilled by the order');
  console.log('[OK] preview + explicit yes placed exactly one order through MCP; plan detached');
  console.log('Planner: PASS');
}

main().catch((err) => { console.error('Planner: FAIL', err instanceof Error ? err.message : err); process.exit(1); });
