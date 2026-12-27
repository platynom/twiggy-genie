// Cart shared live between the web chat and an MCP client. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Real-browser check for Slice 1 (kept outside the repo; no repo dependency added).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
let cartRequests = 0;
page.on('request', (r) => { if (r.url().endsWith('/api/cart') && r.method() === 'GET') cartRequests += 1; });

await page.goto(`${BASE}/login`);
const tag = crypto.randomBytes(4).toString('hex');
const token = await page.evaluate(async ({ tag, pw }) => {
  const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `br-${tag}@example.test`, password: pw, name: 'Browser', address: 'Bengaluru City Center',
      city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }) });
  if (!s.ok) throw new Error(`signup ${s.status}`);
  const t = await fetch('/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"browser"}' });
  return (await t.json()).token;
}, { tag, pw: crypto.randomBytes(12).toString('hex') });

await page.goto(`${BASE}/connect`);
await page.getByRole('heading', { name: 'Try your cart in another assistant' }).waitFor({ timeout: 15000 });
const connectText = await page.locator('#continuity-heading').locator('..').innerText();
assert.ok(!connectText.includes(token), 'token must not appear in the continuity section');
console.log('[OK] /connect shows "Try your cart in another assistant" with no token in the starter prompt');

await page.goto(`${BASE}/chat`);
await page.getByRole('heading', { name: 'Live Cart' }).waitFor({ timeout: 20000 });
await page.waitForTimeout(1500);

const client = new Client({ name: 'browser-check-assistant', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const t0 = Date.now();
await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
await page.getByRole('status').filter({ hasText: 'Cart updated elsewhere' }).waitFor({ timeout: 6000 });
await page.getByText('₹343').first().waitFor({ timeout: 1000 });
console.log(`[OK] chat page showed the external ₹343 cart and an aria-live notice after ${Date.now() - t0} ms`);
await page.screenshot({ path: '/tmp/twiggy-slice1-chat-synced.png' });

// Hidden tab: no polling.
await page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
});
const before = cartRequests;
await page.waitForTimeout(10000);
assert.equal(cartRequests - before, 0, `hidden tab polled ${cartRequests - before} times`);
console.log('[OK] hidden tab: 0 cart polls in 10 s');
await page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(500);
assert.ok(cartRequests > before, 'visible again: immediate re-check expected');
console.log('[OK] tab visible again: immediate re-check');

await client.close();
await browser.close();
console.log('Browser continuity: PASS');
