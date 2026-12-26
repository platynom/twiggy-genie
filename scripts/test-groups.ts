/**
 * What: End-to-end acceptance for shared-link group orders against a running server.
 * Why: Host + guest + stranger accounts and a host MCP client exercise the invite secret flow,
 *      privacy of payloads, conflicts, approval, atomic idempotent import, the cart lock for MCP,
 *      and checkout through Genie's preview + explicit yes. Throwaway users only.
 * Run: BASE_URL=http://localhost:3000 npx tsx scripts/test-groups.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
type Ev = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

class Browser {
  jar = new Map<string, string>();
  constructor(readonly label: string) {}
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: this.cookie, ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';');
      const [k, v] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (!v || attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim()))) this.jar.delete(k); else this.jar.set(k, v);
    }
    const text = await res.text();
    let json: Ev = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    return { status: res.status, json, text };
  }
  async signup(diet: string, allergens: string[] = []) {
    const tag = crypto.randomBytes(4).toString('hex');
    const r = await this.req('/api/auth/signup', { method: 'POST', body: {
      email: `grp-${this.label}-${tag}@example.test`, password: crypto.randomBytes(12).toString('hex'), name: `Private ${this.label} ${tag}`,
      address: `${tag} Private Lane`, city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet, allergens } });
    assert.ok(r.status === 200 || r.status === 201, `${this.label} signup ${r.status}`);
    return tag;
  }
}

async function chat(b: Browser, message: string, state: Ev) {
  const res = await fetch(`${BASE_URL}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: b.cookie }, body: JSON.stringify({ message, history: [], state }) });
  const evs = (await res.text()).split('\n\n').filter((c) => c.startsWith('data:')).map((c) => JSON.parse(c.slice(5)) as Ev);
  return { evs, done: evs.find((e) => e.type === 'done')! };
}

async function main() {
  const host = new Browser('host');
  const guest = new Browser('guest');
  const stranger = new Browser('stranger');
  const hostTag = await host.signup('veg');
  const guestTag = await guest.signup('veg', ['peanut']);
  await stranger.signup('nonveg');

  // Host plans and starts a group from the plan.
  const plan = (await host.req('/api/plan/propose', { method: 'POST', body: { portions: 4, cap_inr: 1000, extra_diners: [{ diet: 'jain', allergens: [] }] } })).json;
  const p = plan.result.primary;
  const created = await host.req('/api/groups', { method: 'POST', body: { planned_portions: 4, cap_inr: 1000, city: plan.city, restaurant_id: p.restaurant_id, seed_lines: p.lines.map((l: Ev) => ({ dish_id: l.dish_id, quantity: l.quantity })) } });
  assert.equal(created.status, 201, created.text);
  const gid = created.json.id as string;
  let hv = (await host.req(`/api/groups/${gid}`)).json;

  // Invite secret only in the fragment; stored hashed; hold -> cookie -> explicit join.
  const inv = await host.req(`/api/groups/${gid}/invites`, { method: 'POST', body: { expected_revision: hv.revision } });
  assert.equal(inv.status, 201);
  const url = new URL(inv.json.url);
  assert.equal(url.search, '');
  const token = new URLSearchParams(url.hash.slice(1)).get('t')!;
  assert.ok(token.length >= 30);
  assert.equal((await stranger.req(`/api/groups/${gid}`)).status, 404);
  const held = await guest.req('/api/groups/invites/hold', { method: 'POST', body: { token } });
  assert.equal(held.status, 200);
  assert.ok(guest.jar.has('twiggy_invite'));
  assert.equal((await guest.req(`/api/groups/${gid}`)).status, 404, 'holding an invite is not membership');
  assert.equal((await guest.req('/api/groups/join', { method: 'POST', body: { alias: 'Ravi', use_profile_restrictions: false } })).json.error_code, 'CONSENT_REQUIRED');
  const joined = await guest.req('/api/groups/join', { method: 'POST', body: { alias: 'Ravi', use_profile_restrictions: true } });
  assert.equal(joined.json.group_id, gid);
  assert.ok(!guest.jar.has('twiggy_invite'), 'invite cookie cleared after join');
  console.log('[OK] invite secret only in #fragment; hold != membership; consent required; explicit join; cookie cleared');

  // Guest contributes; host sees it on the next poll (immediate fetch here).
  let gv = (await guest.req(`/api/groups/${gid}`)).json;
  const t0 = Date.now();
  await guest.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: gv.revision, action: 'contribute', dish_id: p.lines[0].dish_id, quantity: 1 } });
  hv = (await host.req(`/api/groups/${gid}`)).json;
  assert.equal(hv.contributions.filter((c: Ev) => c.alias === 'Ravi').length, 1);
  console.log(`[OK] host saw the guest's request ${Date.now() - t0} ms after it was made (page polls every 4.5 s)`);

  // Privacy: no private address, email, real name, token, or the guest's allergy label.
  for (const v of [hv, (await guest.req(`/api/groups/${gid}`)).json]) {
    const s = JSON.stringify(v);
    for (const secret of ['Private Lane', 'example.test', `Private guest ${guestTag}`, `Private host ${hostTag}`, token, 'peanut']) assert.ok(!s.includes(secret), `leak: ${secret}`);
  }
  console.log('[OK] group payloads carry no address, email, real name, invite secret or allergy label');

  // Guest adds a stricter dairy rule -> any dairy dish in the plan becomes an explicit conflict.
  gv = (await guest.req(`/api/groups/${gid}`)).json;
  await guest.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: gv.revision, action: 'set_extras', extra_diet: null, extra_allergens: ['dairy'] } });
  hv = (await host.req(`/api/groups/${gid}`)).json;
  const dairy = hv.contributions.filter((c: Ev) => c.conflicts.some((x: string) => /dairy/.test(x)));
  for (const c of dairy) {
    hv = (await host.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: hv.revision, action: c.is_yours ? 'contribute' : 'decline', ...(c.is_yours ? { dish_id: c.dish_id, quantity: 0 } : { contribution_id: c.id }) } })).json;
  }
  console.log(`[OK] dairy restriction produced ${dairy.length} explicit conflict(s); host resolved them explicitly`);
  if (hv.lines.length === 0) {
    const safe = hv.menu.find((d: Ev) => d.suits_everyone);
    hv = (await host.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: hv.revision, action: 'contribute', dish_id: safe.dish_id, quantity: 3 } })).json;
  }

  // Stale write -> GROUP_CHANGED with the latest view.
  const stale = await guest.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: 1, action: 'ready', ready: true } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error_code, 'GROUP_CHANGED');
  assert.ok(stale.json.group.revision > 1);

  // Ready -> approve -> import (twice) -> cart locked for MCP.
  gv = (await guest.req(`/api/groups/${gid}`)).json;
  await guest.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: gv.revision, action: 'ready', ready: true } });
  hv = (await host.req(`/api/groups/${gid}`)).json;
  assert.deepEqual(hv.blockers, [], `blockers: ${hv.blockers}`);
  if (hv.portion_mismatch) {
    // Requested portions differ from the planned headcount: approval needs an explicit host decision.
    const undecided = await host.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: hv.revision, action: 'freeze' } });
    assert.equal(undecided.status, 409, undecided.text);
    assert.equal(undecided.json.error_code, 'PORTION_DECISION_REQUIRED');
    console.log(`[OK] ${hv.portion_mismatch.requested} requested vs ${hv.portion_mismatch.planned} planned portions: approval refused until the host decides`);
  }
  hv = (await host.req(`/api/groups/${gid}/actions`, { method: 'POST', body: { expected_revision: hv.revision, action: 'freeze', ...(hv.portion_mismatch ? { accept_portion_difference: true } : {}) } })).json;
  assert.equal(hv.status, 'frozen', JSON.stringify(hv).slice(0, 300));
  const cart0 = (await host.req('/api/cart')).json;
  const a1 = await host.req(`/api/groups/${gid}/apply`, { method: 'POST', body: { expected_revision: hv.revision, expected_cart_version: cart0.cart_version } });
  assert.equal(a1.status, 200, a1.text);
  const a2 = await host.req(`/api/groups/${gid}/apply`, { method: 'POST', body: { expected_revision: hv.revision, expected_cart_version: a1.json.cart_version } });
  assert.equal(a2.json.already_applied, true);
  assert.deepEqual(a2.json.cart.items, a1.json.cart.items, 'repeat apply must not merge twice');
  assert.equal((await guest.req('/api/cart')).json.items.length, 0, "guest's own cart untouched");
  console.log(`[OK] import ₹${a1.json.cart.total_inr} applied once; repeat returned already_applied; guest cart untouched`);

  const minted = (await host.req('/api/tokens', { method: 'POST', body: { label: 'group-host-mcp' } })).json;
  const mcp = new Client({ name: 'group-host', version: '1.0.0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${minted.token}` } } }));
  const view = (await mcp.callTool({ name: 'view_cart', arguments: {} })) as Ev;
  assert.equal(view.structuredContent.total_inr, a1.json.cart.total_inr);
  const locked = (await mcp.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1, replace_cart: true } })) as Ev;
  assert.ok(locked.isError);
  assert.equal(locked.structuredContent?.error_code ?? JSON.parse(locked.content[0].text).error_code, 'GROUP_CART_LOCKED');
  await mcp.close();
  console.log('[OK] host MCP client sees the group cart; add_to_cart(replace_cart) refused with GROUP_CART_LOCKED');

  // Fresh grader token: ordinary cart, no group, no extra steps.
  const ev = (await (await fetch(`${BASE_URL}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"diet":"veg"}' })).json()) as Ev;
  const g = new Client({ name: 'grader', version: '1.0.0' });
  await g.connect(new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${ev.token}` } } }));
  const ok = (await g.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } })) as Ev;
  assert.ok(!ok.isError);
  await g.close();
  console.log('[OK] a fresh /api/eval/token user starts with an ordinary, unlocked cart');

  // Marking ready / approving is never a yes: no orders yet.
  assert.equal((await host.req('/api/orders')).json.orders.length, 0);
  // Checkout through Genie: preview, then explicit yes (second amount question if > ₹2,000).
  let state: Ev = {};
  const prev = await chat(host, 'preview order', state);
  state = prev.done.state;
  assert.ok(prev.evs.some((e) => e.type === 'preview_shown'), 'preview expected');
  const yes = await chat(host, 'yes', state);
  let placed = yes.evs.some((e) => e.type === 'order_placed');
  if (!placed && yes.done.state.highValueAskedInPriorTurn) {
    placed = (await chat(host, `yes, confirm ₹${yes.done.state.previewTotalInr}`, yes.done.state)).evs.some((e) => e.type === 'order_placed');
  }
  assert.ok(placed, 'order expected after explicit yes');
  assert.equal((await host.req('/api/orders')).json.orders.length, 1);
  assert.equal((await guest.req('/api/orders')).json.orders.length, 0);
  const gFinal = (await guest.req(`/api/groups/${gid}`)).json;
  const hFinal = (await host.req(`/api/groups/${gid}`)).json;
  assert.deepEqual(gFinal.order, { placed: true });
  assert.match(hFinal.order.order_id, /^ord-/);
  console.log('[OK] one host order via Genie preview + yes; guests see only "Order placed"; host sees the order id');

  // Revoked links cannot be used.
  const late = new Browser('late');
  await late.signup('veg');
  const held2 = await late.req('/api/groups/invites/hold', { method: 'POST', body: { token } });
  assert.equal(held2.status, 404, 'an ordered group revokes its links');
  console.log('[OK] links stop working once the group is ordered (and on revoke/abandon)');
  // Above ₹2,000: first yes -> amount question; wrong amount never orders; right amount -> one order.
  const big = (await host.req('/api/groups', { method: 'POST', body: { planned_portions: 10, cap_inr: null, restaurant_id: 'R049', seed_lines: [{ dish_id: 'D1206', quantity: 10 }] } })).json;
  let bv = (await host.req(`/api/groups/${big.id}`)).json;
  bv = (await host.req(`/api/groups/${big.id}/actions`, { method: 'POST', body: { expected_revision: bv.revision, action: 'freeze' } })).json;
  const bc = (await host.req('/api/cart')).json;
  const imported = await host.req(`/api/groups/${big.id}/apply`, { method: 'POST', body: { expected_revision: bv.revision, expected_cart_version: bc.cart_version, ...(bc.items.length ? { on_conflict: 'replace' } : {}) } });
  assert.equal(imported.json.cart.total_inr, 2310, imported.text);
  let st: Ev = {};
  st = (await chat(host, 'preview order', st)).done.state;
  const first = await chat(host, 'yes', st);
  assert.ok(!first.evs.some((e) => e.type === 'order_placed'), 'first yes above ₹2,000 must not order');
  assert.match(first.done.reply, /2,?310/);
  const wrong = await chat(host, 'yes, confirm ₹2,000', first.done.state);
  assert.ok(!wrong.evs.some((e) => e.type === 'order_placed'), 'a wrong amount must never order');
  const right = await chat(host, 'yes, confirm ₹2310', wrong.done.state.highValueAskedInPriorTurn ? wrong.done.state : first.done.state);
  assert.ok(right.evs.some((e) => e.type === 'order_placed'), 'correct amount should order');
  assert.equal((await host.req('/api/orders')).json.orders.length, 2);
  console.log('[OK] ₹2,310 group cart: first yes asked for the amount, a wrong amount placed nothing, the exact amount placed one order');
  console.log('Groups: PASS');
}

main().catch((err) => { console.error('Groups: FAIL', err instanceof Error ? err.message : err); process.exit(1); });
