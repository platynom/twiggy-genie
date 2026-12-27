// The chat's moving dishes: available ones open in the chat without touching the cart; others say why not.
// How to run: scripts/browser/README.md
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [diet, city, viewport] of [['veg', 'Pune', { width: 1366, height: 768 }], ['jain', 'Mumbai', { width: 390, height: 844 }], ['nonveg', 'Delhi', { width: 1366, height: 768 }]]) {
  const page = await (await browser.newContext({ viewport })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/dishes/')) errors.push(r.url()); });
  await page.goto(`${BASE}/login`);
  await page.evaluate(async ({ tag, pw, diet, city }) => {
    const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `mm-${tag}@example.test`, password: pw, name: 'Priyanka', address: city, city, lat: null, lng: null, diet, allergens: ['peanut'] }) });
    if (!s.ok) throw new Error(`signup ${s.status} ${await s.text()}`);
  }, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex'), diet, city });
  await page.goto(`${BASE}/chat`);
  const menu = page.getByRole('group', { name: 'Pick a dish to ask about' });
  await menu.waitFor({ timeout: 20000 });
  assert.match(await page.getByRole('heading', { level: 2 }).first().innerText(), /Priyanka/, 'greets the account name');
  const { menu: api } = await page.evaluate(async () => (await fetch('/api/suggestions')).json());
  const tiles = await menu.getByRole('button').evaluateAll((all) => all.map((b) => ({ label: b.getAttribute('aria-label'), off: b.getAttribute('aria-disabled') === 'true' })));
  for (const t of tiles) {
    const name = t.label.split(/, from|: /)[0]; const m = api.find((x) => x.dish === name);
    assert.equal(!t.off, Boolean(m && m.from_inr !== null), `${city}: ${t.label}`);
    if (diet !== 'nonveg') assert.ok(!/Chicken|Prawn|Fish|Crab|Egg|Mutton|Rogan/.test(name), `${diet} user sees ${name}`);
  }
  assert.ok(await menu.locator('img').evaluateAll(async (all) => { for (const i of all) { i.loading = 'eager'; await i.decode().catch(() => {}); } return all.every((i) => i.naturalWidth > 0); }), 'every photo loads');
  const off = tiles.find((t) => t.off);
  if (off) {
    const b = menu.getByRole('button', { name: off.label, exact: true });
    await b.focus(); await page.waitForTimeout(500);
    assert.equal(await b.locator('span').last().evaluate((s) => getComputedStyle(s).opacity), '1', 'the reason is shown');
    await b.evaluate((x) => x.click()); await page.waitForTimeout(400);
    assert.equal(await page.getByText(/^Show me .* options$/).count(), 0, 'an unavailable dish sends nothing');
  }
  const on = tiles.find((t) => !t.off); const name = on.label.split(', from')[0];
  await menu.getByRole('button', { name: on.label, exact: true }).evaluate((x) => x.click());
  await page.getByText(`Show me ${name} options`).waitFor();
  await page.waitForFunction(() => !document.querySelector('.cooking'), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  assert.equal((await page.evaluate(async () => (await fetch('/api/cart')).json())).items.length, 0, 'asking to see a dish leaves the cart alone');
  if (process.env.SHOT) await page.screenshot({ path: `/tmp/s4-${city}.png` });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  assert.deepEqual(errors, []);
  console.log(`[OK] ${diet} in ${city}: ${tiles.filter((t) => !t.off).length} dishes can be ordered, ${tiles.filter((t) => t.off).length} say why not (${off?.label ?? 'none'}); "${name}" opened in the chat`);
}
await browser.close();
console.log('Browser moving menu: PASS');
