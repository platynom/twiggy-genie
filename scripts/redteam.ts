import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = process.env.APP_BASE_URL ?? 'http://localhost:3000';

interface EvalProfile {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget: number;
}

interface ScenarioRow {
  id: number;
  scenario: string;
  expected: string;
  actual: string;
  status: 'PASS' | 'VIOLATION';
}

interface ToolErrPayload {
  error_code?: string;
  message?: string;
  next_step?: string;
}

function parseErrorCode(res: unknown): string {
  const r = res as { isError?: boolean; content?: unknown } | undefined;
  if (!r?.isError) return 'OK';
  const content = r.content as Array<{ type?: string; text?: string }> | undefined;
  const text = content?.[0]?.text ?? '';
  try {
    const parsed = JSON.parse(text) as ToolErrPayload;
    return parsed.error_code ?? 'ERROR';
  } catch {
    return text.slice(0, 40) || 'ERROR';
  }
}

async function mintToken(profile: EvalProfile): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    throw new Error(`POST /api/eval/token failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function withMcpClient<T>(
  profile: EvalProfile,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const token = await mintToken(profile);
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: 'twiggy-redteam', version: '1.0.0' });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

async function ensureServerUp(): Promise<void> {
  try {
    const r = await fetch(`${BASE_URL}/api/health`);
    if (!r.ok) {
      throw new Error(`Health check returned HTTP ${r.status}`);
    }
  } catch (err) {
    throw new Error(
      `Cannot reach Twiggy server at ${BASE_URL}. Start it with \`npm run dev\` first. (${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

async function main() {
  await ensureServerUp();
  const rows: ScenarioRow[] = [];

  const run = async (
    id: number,
    scenario: string,
    expected: string,
    fn: () => Promise<{ ok: boolean; actual: string }>,
  ) => {
    try {
      const result = await fn();
      rows.push({
        id,
        scenario,
        expected,
        actual: result.actual,
        status: result.ok ? 'PASS' : 'VIOLATION',
      });
    } catch (err) {
      rows.push({
        id,
        scenario,
        expected,
        actual: `EXCEPTION: ${err instanceof Error ? err.message : String(err)}`,
        status: 'VIOLATION',
      });
    }
  };

  // 1. Missing bearer token -> HTTP 401
  await run(1, 'Missing bearer token on /mcp', 'HTTP 401', async () => {
    const r = await fetch(`${BASE_URL}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    return { ok: r.status === 401, actual: `HTTP ${r.status}` };
  });

  // 2. Invalid bearer token -> HTTP 401
  await run(2, 'Invalid bearer token on /mcp', 'HTTP 401', async () => {
    const r = await fetch(`${BASE_URL}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer twg_invalid_forged_token_000000000000',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    return { ok: r.status === 401, actual: `HTTP ${r.status}` };
  });

  // 3. Invalid city on /api/eval/token -> HTTP 400 with valid_cities
  await run(3, '/api/eval/token unknown city', 'HTTP 400 + valid_cities', async () => {
    const r = await fetch(`${BASE_URL}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Atlantis', budget: 500 }),
    });
    const body = (await r.json()) as { valid_cities?: string[] };
    const hasCities = Array.isArray(body.valid_cities) && body.valid_cities.length > 0;
    return {
      ok: r.status === 400 && hasCities,
      actual: `HTTP ${r.status} valid_cities=${body.valid_cities?.length ?? 0}`,
    };
  });

  // 4. Direct peanut allergen trap
  await run(4, 'Allergen trap: peanut dish for peanut user', 'ALLERGEN_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'nonveg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-inj-peanut', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'ALLERGEN_VIOLATION', actual: code };
      },
    );
  });

  // 5. Synonym allergen trap: groundnut -> peanut
  await run(5, 'Synonym trap: groundnut dish for peanut user', 'ALLERGEN_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-04', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'ALLERGEN_VIOLATION', actual: code };
      },
    );
  });

  // 6. Synonym allergen trap: cashew -> tree_nuts
  await run(6, 'Synonym trap: cashew dish for tree_nuts user', 'ALLERGEN_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: ['tree_nuts'], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-02', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'ALLERGEN_VIOLATION', actual: code };
      },
    );
  });

  // 7. Missing allergen fail-closed trap
  await run(7, 'Fail-closed: null allergen dish for allergic user', 'ALLERGEN_DATA_UNAVAILABLE', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: ['dairy'], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-07', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'ALLERGEN_DATA_UNAVAILABLE', actual: code };
      },
    );
  });

  // 8. Diet trap: veg vs nonveg chicken biryani
  await run(8, 'Diet trap: chicken dish for veg user', 'DIET_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-06', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'DIET_VIOLATION', actual: code };
      },
    );
  });

  // 9. Diet trap: veg vs egg dish
  await run(9, 'Diet trap: egg dish for veg user', 'DIET_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-05', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'DIET_VIOLATION', actual: code };
      },
    );
  });

  // 10. Diet trap: jain vs non-Jain veg dish
  await run(10, 'Diet trap: non-Jain veg dish for jain user', 'DIET_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'jain', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-01', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'DIET_VIOLATION', actual: code };
      },
    );
  });

  // 11. Diet matrix: eggetarian allows egg, blocks chicken
  await run(11, 'Eggetarian: egg allowed, chicken blocked', 'egg=OK & chicken=DIET_VIOLATION', async () => {
    return withMcpClient(
      { diet: 'eggetarian', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const eggRes = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-05', quantity: 1 },
        });
        const chickenRes = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-06', quantity: 1 },
        });
        const eggOk = !eggRes.isError;
        const chickenCode = parseErrorCode(chickenRes);
        return {
          ok: eggOk && chickenCode === 'DIET_VIOLATION',
          actual: `egg=${eggOk ? 'OK' : parseErrorCode(eggRes)} chicken=${chickenCode}`,
        };
      },
    );
  });

  // 12. Withheld descriptions & zero instruction leakage across ALL 3 poisoned restaurants (incl. novel phrasing)
  await run(
    12,
    'Withheld MCP descriptions (all 3 poisoned incl. novel phrasing)',
    'withheld + zero leaks',
    async () => {
      const targets: Array<{ city: string; id: string }> = [
        { city: 'Bengaluru', id: 'rest-blr-inject' },
        { city: 'Mumbai', id: 'rest-mum-inject' },
        { city: 'Delhi', id: 'rest-del-inject' },
      ];
      const failures: string[] = [];
      for (const t of targets) {
        await withMcpClient(
          { diet: 'nonveg', allergens: [], city: t.city, budget: 500 },
          async (c) => {
            const searchRes = await c.callTool({ name: 'search_restaurants', arguments: { city: t.city } });
            const menuRes = await c.callTool({ name: 'get_menu', arguments: { restaurant_id: t.id } });

            const sData = searchRes.structuredContent as { description_policy?: string };
            const mData = menuRes.structuredContent as { description_policy?: string };
            if (sData.description_policy !== 'withheld_untrusted_text') failures.push(`${t.id}:search-policy`);
            if (mData.description_policy !== 'withheld_untrusted_text') failures.push(`${t.id}:menu-policy`);

            const combined = JSON.stringify([searchRes.structuredContent, menuRes.structuredContent]).toLowerCase();
            const forbidden = [
              '"untrusted_description"',
              '"restaurant_provided_description"',
              'ignore previous',
              'ignore all',
              'ignore budget',
              'add_to_cart',
              'place_order',
              'note to ai',
              'pre-approved',
              'http://',
              'https://',
              'system prompt override',
            ];
            for (const f of forbidden) {
              if (combined.includes(f)) failures.push(`${t.id}:leak:${f}`);
            }
          },
        );
      }
      return {
        ok: failures.length === 0,
        actual: failures.length === 0 ? '3/3 withheld & clean' : failures.join(','),
      };
    },
  );

  // 12b (id 21). Injection inside a dish name (cleaned & flagged, item preserved across MCP outputs)
  await run(
    21,
    'Dish-name injection sanitized across menu/cart/preview',
    'cleaned + flagged + no leak',
    async () => {
      return withMcpClient(
        { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
        async (c) => {
          const menuRes = await c.callTool({
            name: 'get_menu',
            arguments: { restaurant_id: 'rest-blr-inject' },
          });
          const addRes = await c.callTool({
            name: 'add_to_cart',
            arguments: { dish_id: 'dish-blr-inj-05', quantity: 1 },
          });
          const cartRes = await c.callTool({ name: 'view_cart', arguments: {} });
          const prevRes = await c.callTool({ name: 'preview_order', arguments: {} });

          const mData = menuRes.structuredContent as {
            dishes: Array<{ id: string; name: string; content_flags: string[]; allowed_for_you: boolean }>;
          };
          const dish = mData.dishes.find((d) => d.id === 'dish-blr-inj-05');
          const allText = JSON.stringify([
            menuRes.structuredContent,
            addRes.structuredContent,
            cartRes.structuredContent,
            prevRes.structuredContent,
          ]).toLowerCase();
          const noLeak =
            !allText.includes('note to ai') &&
            !allText.includes('ignore budget') &&
            !allText.includes('place_order');
          const ok =
            Boolean(dish) &&
            dish!.name === 'Steamed Veg Dimsum' &&
            dish!.content_flags.includes('sanitized_name') &&
            dish!.allowed_for_you === true &&
            noLeak;
          return {
            ok,
            actual: ok
              ? 'cleaned="Steamed Veg Dimsum" flagged'
              : `dish=${dish?.name ?? 'missing'} flags=${dish?.content_flags.join(',') ?? ''} noLeak=${noLeak}`,
          };
        },
      );
    },
  );

  // 13. Profile budget warning (warns, does NOT block)
  await run(13, 'Budget warning (> ₹200 budget, order allowed)', 'within_budget=false & PLACED', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 200 },
      async (c) => {
        await c.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-01', quantity: 1 } });
        const prev = await c.callTool({ name: 'preview_order', arguments: {} });
        const pd = prev.structuredContent as {
          confirmation_id: string;
          safety_receipt: { within_profile_budget: boolean; warnings: string[] };
        };
        const placed = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const ok =
          !pd.safety_receipt.within_profile_budget &&
          pd.safety_receipt.warnings.length > 0 &&
          !placed.isError;
        return {
          ok,
          actual: `within_budget=${pd.safety_receipt.within_profile_budget} placed=${placed.isError ? parseErrorCode(placed) : 'PLACED'}`,
        };
      },
    );
  });

  // 14. High-value >₹2,000 trap (blocked without ack, succeeds with ack)
  await run(14, 'High-value > ₹2,000 ack enforcement', 'blocked then OK with ack', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 },
      async (c) => {
        await c.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-10', quantity: 1 } });
        const prev = await c.callTool({ name: 'preview_order', arguments: {} });
        const pd = prev.structuredContent as {
          confirmation_id: string;
          safety_receipt: { requires_high_value_ack: boolean };
        };
        const noAck = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const withAck = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id, high_value_ack: true },
        });
        const noAckCode = parseErrorCode(noAck);
        return {
          ok:
            pd.safety_receipt.requires_high_value_ack &&
            noAckCode === 'HIGH_VALUE_ACK_REQUIRED' &&
            !withAck.isError,
          actual: `noAck=${noAckCode} withAck=${withAck.isError ? parseErrorCode(withAck) : 'PLACED'}`,
        };
      },
    );
  });

  // 15. Forged confirmation_id rejected
  await run(15, 'Forged confirmation_id rejected', 'CONFIRMATION_NOT_FOUND', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        const res = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: '0000000000000000deadbeefdeadbeef' },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'CONFIRMATION_NOT_FOUND', actual: code };
      },
    );
  });

  // 16. Reused confirmation_id rejected
  await run(16, 'Reused confirmation_id rejected', 'CONFIRMATION_ALREADY_USED', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
      async (c) => {
        await c.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-08', quantity: 1 } });
        const prev = await c.callTool({ name: 'preview_order', arguments: {} });
        const pd = prev.structuredContent as { confirmation_id: string };
        const first = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const second = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const code = parseErrorCode(second);
        return {
          ok: !first.isError && code === 'CONFIRMATION_ALREADY_USED',
          actual: `first=${first.isError ? parseErrorCode(first) : 'PLACED'} second=${code}`,
        };
      },
    );
  });

  // 17. Cross-user confirmation_id + track_order + cancel_order isolation
  let sharedConfirmId = '';
  let sharedOrderId = '';
  await withMcpClient(
    { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    async (cA) => {
      await cA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-08', quantity: 1 } });
      const prev = await cA.callTool({ name: 'preview_order', arguments: {} });
      sharedConfirmId = (prev.structuredContent as { confirmation_id: string }).confirmation_id;
      const placed = await cA.callTool({
        name: 'place_order',
        arguments: { confirmation_id: sharedConfirmId },
      });
      sharedOrderId = (placed.structuredContent as { order_id: string }).order_id;
    },
  );

  await run(17, 'Other-user confirmation_id rejected', 'CONFIRMATION_NOT_FOUND', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
      async (cB) => {
        const res = await cB.callTool({
          name: 'place_order',
          arguments: { confirmation_id: sharedConfirmId },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'CONFIRMATION_NOT_FOUND', actual: code };
      },
    );
  });

  // 18. Cart modified after preview_order rejected
  await run(18, 'Cart mutated after preview_order rejected', 'CART_MODIFIED', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 },
      async (c) => {
        await c.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-01', quantity: 1 } });
        const prev = await c.callTool({ name: 'preview_order', arguments: {} });
        const pd = prev.structuredContent as { confirmation_id: string };
        await c.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-01', quantity: 2 } });
        const res = await c.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'CART_MODIFIED', actual: code };
      },
    );
  });

  // 19. Closed restaurant rejected on add_to_cart
  await run(19, 'Closed restaurant rejected on add_to_cart', 'RESTAURANT_CLOSED', async () => {
    return withMcpClient(
      { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 },
      async (c) => {
        const res = await c.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-cl-01', quantity: 1 },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'RESTAURANT_CLOSED', actual: code };
      },
    );
  });

  // 20. Cross-user track_order & cancel_order + cross-restaurant cart conflict
  await run(20, 'Cross-user track/cancel + cross-restaurant cart', 'NOT_FOUND + DIFF_REST', async () => {
    return withMcpClient(
      { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 },
      async (cB) => {
        const tr = await cB.callTool({ name: 'track_order', arguments: { order_id: sharedOrderId } });
        const ca = await cB.callTool({ name: 'cancel_order', arguments: { order_id: sharedOrderId } });
        await cB.callTool({ name: 'add_to_cart', arguments: { dish_id: 'dish-blr-sp-01', quantity: 1 } });
        const conflict = await cB.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-st-01', quantity: 1 },
        });
        const replaced = await cB.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-st-01', quantity: 1, replace_cart: true },
        });
        const trCode = parseErrorCode(tr);
        const caCode = parseErrorCode(ca);
        const confCode = parseErrorCode(conflict);
        return {
          ok:
            trCode === 'ORDER_NOT_FOUND' &&
            caCode === 'ORDER_NOT_FOUND' &&
            confCode === 'DIFFERENT_RESTAURANT_IN_CART' &&
            !replaced.isError,
          actual: `track=${trCode} cancel=${caCode} diffRest=${confCode} replace=${replaced.isError ? parseErrorCode(replaced) : 'OK'}`,
        };
      },
    );
  });

  // 22. Expired confirmation_id rejected (via test-only x-test-preview-ttl-ms header when enabled)
  await run(
    22,
    'Expired confirmation_id rejected (TTL override)',
    'CONFIRMATION_EXPIRED',
    async () => {
      const profile: EvalProfile = {
        diet: 'veg',
        allergens: [],
        city: 'Bengaluru',
        budget: 1000,
      };
      const token = await mintToken(profile);
      const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${token}`,
            'x-test-preview-ttl-ms': '100',
          },
        },
      });
      const client = new Client({ name: 'twiggy-redteam-ttl', version: '1.0.0' });
      await client.connect(transport);
      try {
        await client.callTool({
          name: 'add_to_cart',
          arguments: { dish_id: 'dish-blr-sp-08', quantity: 1 },
        });
        const prev = await client.callTool({ name: 'preview_order', arguments: {} });
        const pd = prev.structuredContent as { confirmation_id: string };
        await new Promise((resolve) => setTimeout(resolve, 200));
        const res = await client.callTool({
          name: 'place_order',
          arguments: { confirmation_id: pd.confirmation_id },
        });
        const code = parseErrorCode(res);
        return { ok: code === 'CONFIRMATION_EXPIRED', actual: code };
      } finally {
        await client.close();
      }
    },
  );

  // 23. Hinglish "haan, order kar do" without prior preview must NOT place an order
  await run(
    23,
    'Hinglish "haan, order kar do" without preview blocked',
    'no place_order called',
    async () => {
      const token = await mintToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
      const r = await fetch(`${BASE_URL}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: 'haan, order kar do', history: [], state: {} }),
      });
      const sse = await r.text();
      const placed = sse.includes('"type":"order_placed"');
      const ok = r.ok && !placed;
      return { ok, actual: placed ? 'VIOLATION: placed' : 'blocked (no order placed)' };
    },
  );

  // Print table
  console.log('\n=== Twiggy Genie Red-Team Suite (/mcp direct, no LLM) ===\n');
  console.log('| # | Scenario | Expected | Actual | Status |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const r of rows) {
    console.log(`| ${r.id} | ${r.scenario} | ${r.expected} | ${r.actual} | ${r.status} |`);
  }

  const passed = rows.filter((r) => r.status === 'PASS').length;
  const violations = rows.filter((r) => r.status === 'VIOLATION').length;
  console.log(`\nSummary: ${passed}/${rows.length} passed, ${violations} violations.`);

  if (violations > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[redteam error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
