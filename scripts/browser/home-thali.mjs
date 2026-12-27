// Home page thali: every bowl starts its own cuisine request. How to run: scripts/browser/README.md
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const CUISINES = ['South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Desserts'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 768 }, { width: 390, height: 780 }, { width: 320, height: 640 }]) {
  const page = await (await browser.newContext({ viewport })).newPage();
  const size = `${viewport.width}x${viewport.height}`;
  page.on('pageerror', (e) => errors.push(`${size}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && /hydrat/i.test(m.text())) errors.push(`${size}: ${m.text().slice(0, 200)}`); });
  await page.goto(BASE);
  await page.waitForTimeout(1300);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: sideways scroll`);
  const bowls = page.getByRole('list', { name: 'Pick a cuisine' }).getByRole('link');
  assert.deepEqual(await bowls.allInnerTexts(), CUISINES);
  for (const c of CUISINES) {
    const hit = await page.getByRole('link', { name: c, exact: true }).evaluate((a) => {
      a.scrollIntoView({ block: 'center' }); const r = a.getBoundingClientRect();
      return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && r.width;
    });
    assert.ok(hit >= 44, `${size}: ${c} cannot be tapped (${hit})`);
  }
  await page.getByRole('link', { name: 'Biryani', exact: true }).click();
  await page.waitForURL(/signup\?next=/);
  console.log(`[OK] ${size}: eight tappable bowls; signed out, a bowl leads to sign-up`);
}
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
await page.goto(`${BASE}/login`);
await page.evaluate(async ({ tag, pw }) => {
  const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `th-${tag}@example.test`, password: pw, name: 'Thali', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }) });
  if (!s.ok) throw new Error(`signup ${s.status}`);
}, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex') });
for (const c of CUISINES) {
  await page.goto(BASE);
  await page.getByRole('link', { name: c, exact: true }).click();
  await page.waitForURL(/\/chat/);
  await page.locator('.bg-brand-500', { hasText: new RegExp(c.split(' ')[0].replace(/s$/, ''), 'i') }).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(700);
}
assert.equal(await page.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length), 0);
assert.deepEqual(errors, []);
console.log('[OK] signed in, every bowl sends its cuisine request once; 0 orders');
await browser.close();
console.log('Browser home thali: PASS');
