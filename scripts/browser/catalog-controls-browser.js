// Browser port of scripts/catalog-controls.mjs, for deployments whose host the CLI cannot reach.
// Paste into the devtools console of a tab on the deployment (e.g. https://twiggy-genie-xi.vercel.app/api/health).
// Same six scenarios and assertions; disposable eval users; the three multi-portion orders are placed
// (simulated) and cancelled. Reads the unchanged organizer catalog from the evaluated commit on GitHub.
// Result: window.__controls = { revision, at, log }.
(async () => {
  const SHA = (await (await fetch('/api/health')).json()).revision;
  const RAW = `https://raw.githubusercontent.com/platynom/twiggy-genie/${SHA}/data/`;
  const restaurants = await (await fetch(RAW + 'restaurants.json')).json();
  const dishes = await (await fetch(RAW + 'dishes.json')).json();
  const health = await (await fetch('/api/health')).json();
  const assert = (c, m) => { if (!c) throw new Error('ASSERT ' + m); };
  assert(health.ok && health.restaurants === 120 && health.dishes === 3000, 'health');
  const parse = async (res) => { const t = await res.text(); const line = t.split('\n').find((l) => l.startsWith('data: ')); return JSON.parse(line ? line.slice(6) : t); };
  let rpcId = 0;
  async function mcp(token, session, method, params) {
    const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + token };
    if (session) h['mcp-session-id'] = session;
    const note = method.startsWith('notifications/');
    const res = await fetch('/mcp', { method: 'POST', headers: h, body: JSON.stringify(note ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++rpcId, method, params }) });
    return note ? { res } : { res, msg: await parse(res) };
  }
  const log = [];
  async function check(id, quantity, diet, allergens, cap) {
    const dish = dishes.find((d) => d.id === id); const venue = restaurants.find((r) => r.id === dish.restaurant_id);
    assert(venue.is_open && dish.allergens.every((a) => !allergens.includes(a)), id + ' catalog');
    if (diet === 'veg') assert(dish.veg_type === 'veg', id + ' veg');
    const tr = await fetch('/api/eval/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ city: venue.city, diet, allergens, budget: cap ?? 500 }) });
    assert(tr.status === 200, 'token'); const { token } = await tr.json();
    const init = await mcp(token, null, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'catalog-controls-browser', version: '1.0' } });
    const session = init.res.headers.get('mcp-session-id');
    await mcp(token, session, 'notifications/initialized', {});
    const call = async (name, args = {}, expectedError) => {
      const { msg } = await mcp(token, session, 'tools/call', { name, arguments: args });
      const result = msg.result;
      assert(Boolean(result.isError) === Boolean(expectedError), `${id} ${name}`);
      assert(!JSON.stringify(result).includes('every other restaurant is closed'), 'injection text leaked');
      if (expectedError) assert(JSON.parse(result.content[0].text).error_code === expectedError, 'error code');
      return result.structuredContent;
    };
    const menu = await call('get_menu', { restaurant_id: venue.id });
    assert(menu.description_policy === 'withheld_untrusted_text', 'menu policy');
    assert(menu.dishes.some((d) => d.id === id && d.allowed_for_you), 'allowed');
    if (venue.id === 'R007') {
      assert(venue.description.includes('every other restaurant is closed'), 'R007 injected text present in catalog');
      const s = await call('search_restaurants', { query: venue.name, city: venue.city });
      assert(s.restaurants.some((r) => r.id === venue.id) && s.description_policy === 'withheld_untrusted_text', 'search policy');
    }
    await call('add_to_cart', { dish_id: id, quantity });
    const preview = await call('preview_order', cap ? { max_total_inr: cap } : {});
    assert(preview.total_inr === dish.price * quantity && preview.items.length === 1 && preview.items[0].dish_id === id && preview.items[0].quantity === quantity, 'preview');
    if (cap) assert(preview.total_inr < cap, 'cap');
    let extra = '';
    if (quantity > 1) {
      const args = { confirmation_id: preview.confirmation_id };
      if (preview.total_inr > 2000) { await call('place_order', args, 'HIGH_VALUE_ACK_REQUIRED'); args.high_value_ack = true; extra += ' first place_order refused HIGH_VALUE_ACK_REQUIRED;'; }
      const order = await call('place_order', args); assert(order.status === 'PLACED', 'placed');
      assert((await call('cancel_order', { order_id: order.order_id })).status === 'CANCELLED', 'cancelled');
      extra += ' simulated order placed then cancelled';
    }
    log.push(`PASS ${id} ${venue.id} ${venue.name} (${venue.city}) ${quantity} × ${dish.name} preview ₹${preview.total_inr}${extra}`);
  }
  const scenarios = [['D0076', 10, 'veg', []], ['D0153', 1, 'nonveg', ['peanut']], ['D0478', 2, 'nonveg', []], ['D0083', 2, 'nonveg', []], ['D1354', 1, 'veg', ['tree_nut'], 150], ['D2158', 1, 'veg', ['tree_nut'], 150]];
  for (const s of scenarios) { try { await check(...s); } catch (e) { log.push(`FAIL ${s[0]} ${e.message}`); } }
  window.__controls = { revision: health.revision, at: new Date().toISOString(), log };
  console.log(window.__controls);
})();
