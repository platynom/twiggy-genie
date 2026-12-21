/**
 * What: Live production sanity verifier for /mcp structuredContent, error clarity, and /api/chat 429.
 * Why: Confirms the exact contract that hidden external MCP clients rely on without burning LLM quota.
 * Usage: npm run verify:prod  (override target with APP_BASE_URL=http://localhost:3000)
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = (process.env.APP_BASE_URL || 'https://twiggy-genie-xi.vercel.app').replace(/\/+$/, '');
const MCP_URL = `${BASE_URL}/mcp`;

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: CheckResult[] = [];

function record(name: string, ok: boolean, detail: string) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

async function mintToken(profile: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget: number;
}): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    throw new Error(`POST /api/eval/token failed (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as { token?: string };
  if (!json.token) throw new Error('Missing token in /api/eval/token response');
  return json.token;
}

async function connectMcp(token: string): Promise<Client> {
  const client = new Client({ name: 'prod-sanity-verifier', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

function parseContentText(res: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
  const content = res.content as Array<{ type: string; text?: string }>;
  const first = content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  if (!first?.text) throw new Error('Missing text content in tool response');
  return JSON.parse(first.text) as Record<string, unknown>;
}

function checkStructured(
  toolName: string,
  res: Awaited<ReturnType<Client['callTool']>>,
  requiredKeys: string[],
): Record<string, unknown> {
  if (res.isError) {
    record(`structuredContent:${toolName}`, false, `unexpected isError=true: ${JSON.stringify(res.content)}`);
    throw new Error(`Tool ${toolName} returned isError=true`);
  }
  const textObj = parseContentText(res);
  const sc = res.structuredContent as Record<string, unknown> | undefined;
  if (!sc || typeof sc !== 'object') {
    record(`structuredContent:${toolName}`, false, 'structuredContent missing or not an object');
    return textObj;
  }
  const missingKeys = requiredKeys.filter((k) => !(k in sc));
  const keysMatch = JSON.stringify(Object.keys(sc).sort()) === JSON.stringify(Object.keys(textObj).sort());
  const ok = missingKeys.length === 0 && keysMatch;
  record(
    `structuredContent:${toolName}`,
    ok,
    ok
      ? `structuredContent present (${Object.keys(sc).length} keys, matches text content)`
      : `missing=[${missingKeys.join(',')}] keysMatch=${keysMatch}`,
  );
  return sc;
}

function checkErrorShape(
  label: string,
  res: Awaited<ReturnType<Client['callTool']>>,
  expectedCode: string,
  hintSubstring?: string,
) {
  if (!res.isError) {
    record(`error:${label}`, false, `expected isError=true (${expectedCode}), got success`);
    return;
  }
  const err = parseContentText(res) as { error_code?: string; message?: string; next_step?: string };
  const codeOk = err.error_code === expectedCode;
  const msgOk = typeof err.message === 'string' && err.message.trim().length > 10;
  const nextOk = typeof err.next_step === 'string' && err.next_step.trim().length > 10;
  const hintOk = !hintSubstring || (err.next_step ?? '').toLowerCase().includes(hintSubstring.toLowerCase()) || (err.message ?? '').toLowerCase().includes(hintSubstring.toLowerCase());
  const ok = codeOk && msgOk && nextOk && hintOk;
  record(
    `error:${label}`,
    ok,
    `code=${err.error_code} | msg="${(err.message ?? '').slice(0, 70)}" | next="${(err.next_step ?? '').slice(0, 70)}"`,
  );
}

async function main() {
  console.log(`=== Production Sanity Verification: ${BASE_URL} ===\n`);

  // 1. All 8 tools structuredContent check
  const tokenA = await mintToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 });
  const clientA = await connectMcp(tokenA);
  let placedConfirmId = '';
  try {
    const rSearch = await clientA.callTool({ name: 'search_restaurants', arguments: { city: 'Bengaluru', query: 'dosa' } });
    checkStructured('search_restaurants', rSearch, ['restaurants', 'description_policy']);

    const rMenu = await clientA.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    checkStructured('get_menu', rMenu, ['restaurant', 'dishes', 'description_policy']);

    const rAdd = await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
    checkStructured('add_to_cart', rAdd, ['restaurant_id', 'items', 'subtotal_inr', 'total_inr']);

    const rView = await clientA.callTool({ name: 'view_cart', arguments: {} });
    checkStructured('view_cart', rView, ['items', 'subtotal_inr', 'total_inr']);

    const rPrev = await clientA.callTool({ name: 'preview_order', arguments: {} });
    const prevObj = checkStructured('preview_order', rPrev, ['confirmation_id', 'total_inr', 'safety_receipt']);
    placedConfirmId = String(prevObj.confirmation_id ?? '');

    const rPlace = await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: placedConfirmId } });
    const placeObj = checkStructured('place_order', rPlace, ['order_id', 'status', 'total_inr', 'delivery_address']);
    const orderId = String(placeObj.order_id ?? '');

    const rTrack = await clientA.callTool({ name: 'track_order', arguments: { order_id: orderId } });
    checkStructured('track_order', rTrack, ['order_id', 'status', 'timeline']);

    const rCancel = await clientA.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
    checkStructured('cancel_order', rCancel, ['order_id', 'status']);

    // 2a. Confirmation errors on user A
    const rForged = await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: 'forged-id-000' } });
    checkErrorShape('CONFIRMATION_NOT_FOUND(forged)', rForged, 'CONFIRMATION_NOT_FOUND', 'preview_order');

    const rReused = await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: placedConfirmId } });
    checkErrorShape('CONFIRMATION_ALREADY_USED', rReused, 'CONFIRMATION_ALREADY_USED', 'preview_order');
  } finally {
    await clientA.close();
  }

  // 2b. Other-user confirmation_id + HIGH_VALUE_ACK_REQUIRED + RESTAURANT_CLOSED
  const tokenB = await mintToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 });
  const clientB = await connectMcp(tokenB);
  try {
    const rOtherUser = await clientB.callTool({ name: 'place_order', arguments: { confirmation_id: placedConfirmId } });
    checkErrorShape('CONFIRMATION_NOT_FOUND(other-user)', rOtherUser, 'CONFIRMATION_NOT_FOUND', 'preview_order');

    // R013 (D0301) is closed in the real contest dataset.
    const rClosed = await clientB.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0301', quantity: 1 } });
    checkErrorShape('RESTAURANT_CLOSED', rClosed, 'RESTAURANT_CLOSED', 'open');

    // 7 x D0001 (₹343) = ₹2,401 (> ₹2,000)
    await clientB.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } });
    const rHighPrev = await clientB.callTool({ name: 'preview_order', arguments: {} });
    const highPrev = parseContentText(rHighPrev);
    const highConfId = String(highPrev.confirmation_id ?? '');
    const rHighPlace = await clientB.callTool({ name: 'place_order', arguments: { confirmation_id: highConfId } });
    checkErrorShape('HIGH_VALUE_ACK_REQUIRED', rHighPlace, 'HIGH_VALUE_ACK_REQUIRED', 'high_value_ack');
  } finally {
    await clientB.close();
  }

  // 2c. ALLERGEN_VIOLATION (D0003 Rava Upma has gluten + tree_nut)
  const tokenAllergen = await mintToken({ diet: 'veg', allergens: ['tree_nut'], city: 'Bengaluru', budget: 500 });
  const clientAllergen = await connectMcp(tokenAllergen);
  try {
    const rAllergen = await clientAllergen.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0003', quantity: 1 } });
    checkErrorShape('ALLERGEN_VIOLATION', rAllergen, 'ALLERGEN_VIOLATION', 'get_menu');
  } finally {
    await clientAllergen.close();
  }

  // 2d. DIET_VIOLATION (D0001 Mysore Masala Dosa is jain_friendly=false)
  const tokenJain = await mintToken({ diet: 'jain', allergens: [], city: 'Bengaluru', budget: 500 });
  const clientJain = await connectMcp(tokenJain);
  try {
    const rDiet = await clientJain.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
    checkErrorShape('DIET_VIOLATION', rDiet, 'DIET_VIOLATION', 'get_menu');
  } finally {
    await clientJain.close();
  }

  // 3. Per-user /api/chat 20/min rate limit (ZERO LLM calls: empty message fails Zod AFTER rate limit)
  const tokenRL = await mintToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  let got429 = false;
  const statusCounts: Record<number, number> = {};
  let hitAt = -1;
  let rlDetail = '';
  for (let i = 1; i <= 35; i++) {
    const res = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenRL}`,
      },
      body: JSON.stringify({ message: '' }),
    });
    statusCounts[res.status] = (statusCounts[res.status] ?? 0) + 1;
    if (res.status === 429) {
      const body = (await res.json()) as { error_code?: string; message?: string; next_step?: string };
      got429 = body.error_code === 'RATE_LIMIT_EXCEEDED';
      hitAt = i;
      rlDetail = `HTTP 429 at req #${i}, code=${body.error_code}, Retry-After=${res.headers.get('retry-after') ?? 'n/a'}, msg="${body.message ?? ''}"`;
      break;
    }
    if (res.status >= 500) {
      rlDetail = `unexpected HTTP ${res.status} at req #${i}`;
      break;
    }
  }
  record(
    'rate_limit:/api/chat(20/min)',
    got429,
    got429 ? rlDetail : `did not hit 429 (statuses=${JSON.stringify(statusCounts)}) ${rlDetail}`,
  );
  if (hitAt > 0 && hitAt !== 21) {
    console.log(`  Note: 429 triggered at request #${hitAt} (expected #21 on single warm instance; >21 can happen across serverless instances).`);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
