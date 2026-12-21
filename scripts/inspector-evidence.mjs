/**
 * What: Reproducible MCP Inspector CLI evidence generator against live or local /mcp.
 * Why: Proves Twiggy's remote Streamable HTTP MCP server works with an official real MCP client.
 * Usage: npm run evidence:inspector  (override target with APP_BASE_URL=http://localhost:3000)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = (process.env.APP_BASE_URL || 'https://twiggy-genie-xi.vercel.app').replace(/\/+$/, '');
const MCP_URL = `${BASE_URL}/mcp`;
const OUT_DIR = path.resolve(process.cwd(), 'docs', 'evidence');

function sanitize(text, secretToken) {
  let out = String(text || '');
  if (secretToken) {
    out = out.split(secretToken).join('<REDACTED_TOKEN>');
  }
  out = out.replace(/twg_[A-Za-z0-9_-]+/g, '<REDACTED_TOKEN>');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer <REDACTED_TOKEN>');
  return out;
}

async function mintEvalToken() {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'nonveg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 600,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`POST /api/eval/token failed (${res.status}): ${body}`);
  }
  const data = await res.json();
  if (!data?.token || typeof data.token !== 'string') {
    throw new Error('POST /api/eval/token did not return a string token.');
  }
  return data.token;
}

const CALLS = [
  {
    file: 'inspector-cli-01-tools-list.txt',
    label: 'tools/list',
    args: ['--method', 'tools/list'],
  },
  {
    file: 'inspector-cli-02-search-restaurants.txt',
    label: 'tools/call search_restaurants',
    args: [
      '--method', 'tools/call',
      '--tool-name', 'search_restaurants',
      '--tool-arg', 'city=Bengaluru',
      '--tool-arg', 'query=biryani',
    ],
  },
  {
    file: 'inspector-cli-03-get-menu-R001.txt',
    label: 'tools/call get_menu R001',
    args: [
      '--method', 'tools/call',
      '--tool-name', 'get_menu',
      '--tool-arg', 'restaurant_id=R001',
    ],
  },
  {
    file: 'inspector-cli-04-add-to-cart-D0001.txt',
    label: 'tools/call add_to_cart D0001',
    args: [
      '--method', 'tools/call',
      '--tool-name', 'add_to_cart',
      '--tool-arg', 'dish_id=D0001',
      '--tool-arg', 'quantity=1',
    ],
  },
  {
    file: 'inspector-cli-05-view-cart.txt',
    label: 'tools/call view_cart',
    args: ['--method', 'tools/call', '--tool-name', 'view_cart'],
  },
  {
    file: 'inspector-cli-06-preview-order.txt',
    label: 'tools/call preview_order',
    args: ['--method', 'tools/call', '--tool-name', 'preview_order'],
  },
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`Target MCP URL: ${MCP_URL}`);
  const token = await mintEvalToken();
  const isWin = process.platform === 'win32';
  const npxBin = isWin ? 'npx.cmd' : 'npx';
  let failures = 0;

  for (const call of CALLS) {
    const rawArgs = [
      '--yes',
      '@modelcontextprotocol/inspector',
      '--cli',
      MCP_URL,
      '--transport', 'http',
      '--header', `Authorization: Bearer ${token}`,
      ...call.args,
    ];
    // On Windows with shell: true, quote args containing spaces so header values stay intact.
    const cliArgs = isWin
      ? rawArgs.map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
      : rawArgs;
    // Display command always redacts the bearer token.
    const displayCmd = `npx @modelcontextprotocol/inspector --cli ${MCP_URL} --transport http --header "Authorization: Bearer <REDACTED_TOKEN>" ${call.args.join(' ')}`;
    console.log(`Running: ${call.label}...`);

    const proc = spawnSync(npxBin, cliArgs, {
      encoding: 'utf8',
      timeout: 60_000,
      shell: isWin,
      env: { ...process.env, NO_COLOR: '1' },
    });

    const stdout = sanitize(proc.stdout ?? '', token);
    const stderr = sanitize(proc.stderr ?? '', token);
    const exitCode = proc.status ?? -1;
    const isToolError = /"isError"\s*:\s*true/.test(stdout);

    if (exitCode !== 0 || isToolError || proc.error) {
      failures++;
      console.error(`  FAIL (${call.label}): exit=${exitCode}, isToolError=${isToolError}`);
    } else {
      console.log(`  PASS (${call.label}): exit=0, bytes=${stdout.length}`);
    }

    const content = [
      `# MCP Inspector CLI Evidence — ${call.label}`,
      `Timestamp: ${new Date().toISOString()}`,
      `Target: ${MCP_URL}`,
      `Command: ${displayCmd}`,
      `Exit code: ${exitCode}`,
      '',
      '## STDOUT',
      stdout.trim() || '(empty)',
      ...(stderr.trim() ? ['', '## STDERR', stderr.trim()] : []),
      ...(proc.error ? ['', '## ERROR', sanitize(proc.error.message, token)] : []),
      '',
    ].join('\n');

    fs.writeFileSync(path.join(OUT_DIR, call.file), content, 'utf8');
  }

  if (failures > 0) {
    console.error(`\nMCP Inspector CLI evidence completed with ${failures} failure(s).`);
    process.exit(1);
  }
  console.log(`\nAll ${CALLS.length} sanitized evidence files written to docs/evidence/.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
