// Core order journey. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Browser checks for the uncommitted final-review UI fixes. Local mock server, disposable accounts.
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let failed = 0;
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' · ' + d : ''}`); if (!ok) failed++; };
const errors = [];
async function page(w = 1440, h = 900) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
  await p.goto(`${BASE}/login`);
  return { ctx, p };
}
const acct = () => ({ email: `qa-${crypto.randomBytes(4).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex'), name: 'Guest', address: 'Indiranagar, Bengaluru', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg', allergens: [], default_budget: 500 });
const api = (p, url, body, method = 'POST') => p.evaluate(async ([u, bd, m]) => { const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: bd ? JSON.stringify(bd) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, body, method]);

// A. sign-up lists the six served cities
{ const { ctx, p } = await page(390, 844); await p.goto(`${BASE}/signup`);
  const opts = await p.locator('select').first().locator('option').allTextContents();
  check('signup: six served cities', JSON.stringify(opts) === JSON.stringify(['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']), opts.join(','));
  await ctx.close(); }

// B. login with the network down shows an error
{ const { ctx, p } = await page(390, 844);
  await p.fill('input[type=email]', 'nobody@example.test'); await p.fill('input[type=password]', 'x'.repeat(12));
  await ctx.setOffline(true); await p.locator('button[type=submit]').click(); await p.waitForTimeout(800);
  check('login offline: error shown', await p.getByText('Could not reach the server').isVisible());
  check('login offline: button re-enabled', await p.locator('button[type=submit]').isEnabled());
  await ctx.setOffline(false); await ctx.close(); }

// C. profile: minting a token keeps unsaved edits; city is a served-city select
{ const { ctx, p } = await page(); const a = acct(); await api(p, '/api/auth/signup', a);
  await p.goto(`${BASE}/profile`); await p.getByText('Mint new MCP token').waitFor();
  await p.locator('select').first().selectOption('Pune');
  await p.getByRole('button', { name: 'soy', exact: true }).click();
  await p.getByText('Mint new MCP token').click(); await p.waitForTimeout(1200);
  check('profile: city edit kept after mint', (await p.locator('select').first().inputValue()) === 'Pune');
  check('profile: allergen edit kept after mint', (await p.getByRole('button', { name: 'soy', exact: true }).getAttribute('aria-pressed')) === 'true');
  check('profile: token shown once', await p.getByLabel('Copy token').isVisible());
  // revoked tokens are labelled
  const list = (await api(p, '/api/tokens', null, 'GET')).json.tokens;
  await api(p, `/api/tokens/${list[0].id}`, null, 'DELETE');
  await p.reload(); await p.getByText('Mint new MCP token').waitFor(); await p.waitForTimeout(500);
  check('profile: revoked token labelled revoked', await p.locator('.chip', { hasText: 'revoked' }).count() >= 1);
  await ctx.close(); }

// D. connect: revoking the just-minted token removes it from the configs
{ const { ctx, p } = await page(); await api(p, '/api/auth/signup', acct());
  await p.goto(`${BASE}/connect`); await p.getByText('Mint MCP Token').click(); await p.waitForTimeout(1200);
  const before = await p.locator('body').innerText();
  check('connect: token filled into configs', !before.includes('<YOUR_TOKEN>'));
  await p.getByRole('button', { name: 'Revoke' }).first().click(); await p.waitForTimeout(1200);
  check('connect: revoked token removed from configs', (await p.locator('body').innerText()).includes('<YOUR_TOKEN>'));
  await ctx.close(); }

// E. tracking: no raw status names; finished orders have no status button
{ const { ctx, p } = await page(); await api(p, '/api/auth/signup', acct());
  await api(p, '/api/cart/items', { dish_id: 'D0001', quantity: 1, mode: 'set' });
  const pv = await api(p, '/api/orders/preview', {});
  const od = await api(p, '/api/orders', { confirmation_id: pv.json?.confirmation_id });
  check('tracking: simulated order placed', od.status < 300, String(od.status));
  await p.goto(`${BASE}/chat`); await p.waitForTimeout(2500);
  const cancel = p.getByRole('button', { name: 'Cancel', exact: true }).first();
  if (await cancel.count()) { await cancel.click(); await p.waitForTimeout(2000); }
  const text = await p.locator('main').innerText();
  check('tracking: cancel message in plain words', /status: cancelled\./.test(text), (text.match(/status: [^\n]*/) || [''])[0]);
  check('tracking: no DELIVERED/CANCELLED status button', await p.getByRole('button', { name: /^(DELIVERED|CANCELLED)$/ }).count() === 0);
  check('tracking: no raw OUT_FOR_DELIVERY', !text.includes('OUT_FOR_DELIVERY'));
  await ctx.close(); }

// F. a chat stream that closes without a reply does not stay on "Thinking"
{ const { ctx, p } = await page(); await api(p, '/api/auth/signup', acct());
  await p.route('**/api/chat', (r) => r.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }));
  await p.goto(`${BASE}/chat`); const box = p.getByLabel('Message Genie'); await box.waitFor();
  await box.fill('something spicy'); await box.press('Enter'); await p.waitForTimeout(2000);
  check('chat: empty stream ends with an error, not Thinking', await p.getByText('The reply was interrupted').isVisible() && !(await p.getByText('Thinking...').count()));
  await ctx.close(); }

check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
