/**
 * What: Release parity check: `npm run release:check -- --url <base> --sha <commit>`.
 * Why: "Deployed" must mean the server runs the intended commit with the full catalog
 *      and the exact MCP contract, not just that some deployment is up.
 * Called by: DEPLOY_CHECKLIST.md (owner step after each production deploy).
 * Side effects: creates ONE disposable eval user (POST /api/eval/token: fresh profile, empty cart),
 *      adds one dish to that user's cart and requests one preview. It never places an order and
 *      touches no other user's data. It cannot run against a database without write access.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getArgValue } from '../src/agent/eval-args';

const REQUIRED_TOOLS = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order'];

async function main() {
  const argv = process.argv.slice(2);
  const base = new URL(getArgValue(argv, '--url') ?? process.env.APP_BASE_URL ?? 'http://localhost:3000');
  const expected = getArgValue(argv, '--sha') ?? execSync('git rev-parse HEAD').toString().trim();
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  const health = await (await fetch(new URL('/api/health', base))).json() as {
    ok?: boolean; db?: string; restaurants?: number; dishes?: number; revision?: string | null; schema?: string | null;
  };
  const revision = health.revision ?? '';
  checks.push({ name: 'health ok', ok: health.ok === true, detail: `db=${health.db}` });
  checks.push({
    name: 'revision matches',
    ok: Boolean(revision) && (revision.startsWith(expected) || expected.startsWith(revision)),
    detail: `server=${revision || 'unset'} expected=${expected}`,
  });
  checks.push({ name: 'catalog 120/3000', ok: health.restaurants === 120 && health.dishes === 3000, detail: `${health.restaurants}/${health.dishes}` });
  // The code needs every migration in ./drizzle. Neon production never migrates at runtime.
  const latest = fs.readdirSync(path.join(process.cwd(), 'drizzle')).filter((f) => f.endsWith('.sql')).sort().at(-1) ?? null;
  checks.push({ name: 'schema migrated', ok: health.schema === latest, detail: `server=${health.schema ?? 'unknown'} expected=${latest}` });

  const tokenRes = await fetch(new URL('/api/eval/token', base), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['tree-nuts'], city: 'Bengaluru', budget: 500 }),
  });
  const { token, profile } = await tokenRes.json() as { token?: string; profile?: { allergens?: string[] } };
  checks.push({ name: 'eval token', ok: tokenRes.status === 200 && Boolean(token), detail: `HTTP ${tokenRes.status}` });
  checks.push({ name: 'allergen normaliser deployed', ok: profile?.allergens?.includes('tree_nut') === true, detail: JSON.stringify(profile?.allergens) });

  if (token) {
    const client = new Client({ name: 'twiggy-release-check', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    // Exactly the eight public tools: none missing, none extra, no duplicate names.
    const missing = REQUIRED_TOOLS.filter((t) => !tools.includes(t));
    const extra = [...new Set(tools)].filter((t) => !REQUIRED_TOOLS.includes(t));
    const exact = missing.length === 0 && extra.length === 0 && tools.length === REQUIRED_TOOLS.length && new Set(tools).size === tools.length;
    checks.push({ name: 'exactly 8 unique MCP tools', ok: exact,
      detail: exact ? tools.join(',') : `count=${tools.length} unique=${new Set(tools).size}${missing.length ? ` missing ${missing.join(',')}` : ''}${extra.length ? ` extra ${extra.join(',')}` : ''}` });
    const cap = tools.length ? (await client.listTools()).tools.find((t) => t.name === 'preview_order') : undefined;
    checks.push({
      name: 'max_total_inr deployed',
      ok: JSON.stringify(cap?.inputSchema ?? {}).includes('max_total_inr'),
      detail: 'preview_order input schema',
    });
    // Ordinary preview on the fresh eval user's own cart. Never places an order.
    const added = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } }) as { isError?: boolean };
    const preview = await client.callTool({ name: 'preview_order', arguments: {} }) as { isError?: boolean; structuredContent?: { total_inr?: number; confirmation_id?: string } };
    checks.push({
      name: 'ordinary preview (no order)',
      ok: !added.isError && !preview.isError && preview.structuredContent?.total_inr === 343 && Boolean(preview.structuredContent?.confirmation_id),
      detail: `D0001 -> ₹${preview.structuredContent?.total_inr ?? '?'}`,
    });
    await client.close();
  }

  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name.padEnd(30)} ${c.detail}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(failed ? `\nRelease check FAILED (${failed})` : '\nRelease check PASSED');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(`[release-check error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
