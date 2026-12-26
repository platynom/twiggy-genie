/**
 * What: Prints the live /mcp tools/list (names, input/output schemas) as stable JSON.
 * Why: Contract guard: diff the snapshot before and after a change to prove no tool was
 *      added, renamed, or given a new required argument.
 * Called by: owner/CI ad hoc: `APP_BASE_URL=http://localhost:3000 npx tsx scripts/snapshot-tools.ts`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = new URL(process.env.APP_BASE_URL ?? 'http://localhost:3000');
const tokenRes = await fetch(new URL('/api/eval/token', base), {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
});
const { token } = await tokenRes.json() as { token: string };
const client = new Client({ name: 'twiggy-snapshot', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
}));
const { tools } = await client.listTools();
const stable = tools
  .map((t) => ({ name: t.name, required: (t.inputSchema as { required?: string[] }).required ?? [],
    input: t.inputSchema, output: t.outputSchema }))
  .sort((a, b) => a.name.localeCompare(b.name));
console.log(JSON.stringify(stable, null, 2));
await client.close();
