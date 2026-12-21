import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
].sort();

async function main() {
  // 1. Unauthenticated POST /mcp must return 401
  const unauthRes = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(unauthRes.status, 401, `Expected 401 without bearer token, got ${unauthRes.status}`);
  console.log('[OK] Unauthenticated POST /mcp -> 401');

  // 2. Mint fresh eval token (Bengaluru, veg, peanut allergy)
  const tokenRes = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
  });
  assert.equal(tokenRes.status, 200, `Failed to mint eval token: ${tokenRes.status}`);
  const { token } = (await tokenRes.json()) as { token: string };
  assert.ok(token.length >= 32, 'Token must be >= 32 chars');
  console.log(`[OK] Minted eval token (${token.slice(0, 12)}...)`);

  // 3. Connect official MCP SDK client via StreamableHTTPClientTransport
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  const client = new Client({ name: 'twiggy-mcp-smoke-test', version: '1.0.0' });
  await client.connect(transport);

  try {
    const toolsList = await client.listTools();
    const names = toolsList.tools.map((t) => t.name).sort();
    assert.deepEqual(names, EXPECTED_TOOLS, `Tool mismatch: ${names.join(', ')}`);
    for (const tool of toolsList.tools) {
      assert.ok(tool.inputSchema, `Missing inputSchema on ${tool.name}`);
      assert.ok(tool.outputSchema, `Missing outputSchema on ${tool.name}`);
    }
    console.log('[OK] listTools() returned all 8 exact tools with input & output schemas');

    // 4. Real-data happy path explicitly verifying exact contest IDs R001 and D0001
    const search = await client.callTool({
      name: 'search_restaurants',
      arguments: { city: 'Bengaluru', query: 'dosa' },
    });
    assert.ok(!search.isError, 'search_restaurants failed');
    const searchData = search.structuredContent as {
      description_policy: string;
      restaurants: Array<{ id: string; is_open: boolean; open_hours: string }>;
    };
    assert.equal(searchData.description_policy, 'withheld_untrusted_text');
    assert.ok(
      searchData.restaurants.some((r) => r.id === 'R001'),
      'Expected exact real restaurant id R001 in search results',
    );
    console.log(`[OK] search_restaurants -> found ${searchData.restaurants.length} (includes R001, withheld policy)`);

    const menu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    assert.ok(!menu.isError, 'get_menu(R001) failed');
    const menuData = menu.structuredContent as {
      description_policy: string;
      restaurant: { id: string; open_hours: string; price_band: number };
      dishes: Array<{ id: string; veg_type: string; prep_minutes: number; allowed_for_you: boolean }>;
    };
    assert.equal(menuData.description_policy, 'withheld_untrusted_text');
    assert.equal(menuData.restaurant.id, 'R001');
    assert.equal(menuData.dishes.length, 25, 'Expected 25 dishes for R001');
    const d0001 = menuData.dishes.find((d) => d.id === 'D0001');
    assert.ok(d0001 && d0001.allowed_for_you, 'Expected D0001 (Mysore Masala Dosa) to be allowed');
    console.log(`[OK] get_menu(R001) -> ${menuData.dishes.length} dishes (D0001 allowed, prep=${d0001.prep_minutes}m)`);

    const added = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 },
    });
    assert.ok(!added.isError, 'add_to_cart(D0001) failed');
    console.log('[OK] add_to_cart(D0001) -> qty 1');

    const cart = await client.callTool({ name: 'view_cart', arguments: {} });
    assert.ok(!cart.isError, 'view_cart failed');
    const cartData = cart.structuredContent as {
      item_count: number;
      subtotal_inr: number;
      total_inr: number;
    };
    assert.equal(cartData.item_count, 1);
    assert.equal(cartData.total_inr, 343, 'Expected total_inr === subtotal_inr === 343 (no delivery fee)');
    assert.equal(cartData.total_inr, cartData.subtotal_inr);
    assert.equal('delivery_fee_inr' in cartData, false, 'delivery_fee_inr must not be present');
    console.log(`[OK] view_cart -> item_count=${cartData.item_count}, total=₹${cartData.total_inr} (no delivery fee)`);

    const preview = await client.callTool({ name: 'preview_order', arguments: {} });
    assert.ok(!preview.isError, 'preview_order failed');
    const previewData = preview.structuredContent as { confirmation_id: string; total_inr: number };
    assert.ok(previewData.confirmation_id.length === 32, 'confirmation_id must be 128-bit hex (32 chars)');
    console.log(`[OK] preview_order -> confirmation_id=${previewData.confirmation_id.slice(0, 8)}...`);

    const placed = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: previewData.confirmation_id },
    });
    assert.ok(!placed.isError, 'place_order failed');
    const placedData = placed.structuredContent as {
      order_id: string;
      status: string;
      delivery_address: string;
    };
    assert.equal(placedData.status, 'PLACED');
    assert.equal(placedData.delivery_address, 'Bengaluru City Center');
    console.log(`[OK] place_order -> ${placedData.order_id} (${placedData.status}, addr="${placedData.delivery_address}")`);

    const tracked = await client.callTool({
      name: 'track_order',
      arguments: { order_id: placedData.order_id },
    });
    assert.ok(!tracked.isError, 'track_order failed');
    const trackedData = tracked.structuredContent as { status: string };
    assert.equal(trackedData.status, 'PLACED');
    console.log(`[OK] track_order -> ${trackedData.status}`);

    const cancelled = await client.callTool({
      name: 'cancel_order',
      arguments: { order_id: placedData.order_id },
    });
    assert.ok(!cancelled.isError, 'cancel_order failed');
    const cancelledData = cancelled.structuredContent as { status: string };
    assert.equal(cancelledData.status, 'CANCELLED');
    console.log(`[OK] cancel_order -> ${cancelledData.status}`);
  } finally {
    await client.close();
  }

  console.log('\nMCP smoke test PASSED (real IDs R001/D0001 + all 8 tools verified with structuredContent).');
}

main().catch((err) => {
  console.error('[MCP test FAILED]', err);
  process.exit(1);
});
