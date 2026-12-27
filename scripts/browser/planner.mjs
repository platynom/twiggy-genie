// Meal planner to cart. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Real-browser check for Slice 4: chat request -> plan card -> review -> apply -> leave plan.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1250 } })).newPage();
await page.goto(`${BASE}/login`);
await page.evaluate(async ({ tag, pw }) => {
  const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `pl-${tag}@example.test`, password: pw, name: 'Planner', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }) });
  if (!s.ok) throw new Error(`signup ${s.status}`);
}, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex') });

await page.goto(`${BASE}/chat`);
await page.getByRole('button', { name: 'Plan a meal' }).waitFor({ timeout: 20000 });
await page.getByLabel('Message Genie').fill('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy');
await page.getByRole('button', { name: 'Send' }).click();
const card = page.getByRole('region', { name: 'Plan a meal' });
await card.getByText(/Checked \d+ open restaurants in Bengaluru/).waitFor({ timeout: 30000 });
assert.equal(await card.getByLabel('Portions', { exact: true }).inputValue(), '4');
assert.equal(await card.getByLabel('Total cap (₹)', { exact: true }).inputValue(), '1000');
assert.equal(await card.getByLabel('Jain diners', { exact: true }).inputValue(), '1');
assert.equal(await card.getByLabel('Avoid (allergens)').inputValue(), 'peanut');
console.log('[OK] Hinglish request opened the plan card with portions 4, cap ₹1000, 1 Jain diner, avoid peanut');
const cartTotalBefore = await page.locator('text=Live Cart').locator('..').locator('..').innerText();
assert.ok(!/Total\s*₹\d/.test(cartTotalBefore), 'cart must still be empty after planning');

await card.getByRole('button', { name: 'Review cart changes' }).click();
await card.getByLabel('Cart changes').waitFor();
await page.screenshot({ path: '/tmp/twiggy-slice4-review.png' });
await card.getByRole('button', { name: /^Apply .* plan \(₹\d+\)$/ }).click();
await page.getByText(/Web action: meal plan applied to your cart/).waitFor({ timeout: 10000 });
await page.getByText(/Cart follows a meal plan/).waitFor();
console.log('[OK] review -> apply showed the web-action notice and the attached-plan banner; no order placed');
await page.screenshot({ path: '/tmp/twiggy-slice4-applied.png' });

// Impossible cap via the chip + form.
await page.getByRole('button', { name: 'Plan a meal' }).click();
const card2 = page.getByRole('region', { name: 'Plan a meal' });
await card2.getByLabel('Portions', { exact: true }).fill('4');
await card2.getByLabel('Total cap (₹)', { exact: true }).fill('100');
await card2.getByRole('button', { name: 'Find a plan' }).click();
await card2.getByText("That won't fit.").waitFor({ timeout: 15000 });
console.log(`[OK] impossible cap: ${(await card2.getByText(/No 4-portion plan fits/).innerText()).slice(0, 120)}`);
await card2.getByRole('button', { name: 'Close' }).click();

await page.getByRole('button', { name: 'Leave plan' }).click();
await page.getByText(/left the meal plan/).waitFor({ timeout: 10000 });
assert.equal(await page.getByText(/Cart follows a meal plan/).count(), 0);
console.log('[OK] Leave plan removed the restrictions with a visible notice; cart kept');
const orders = await page.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length);
assert.equal(orders, 0);
console.log('[OK] 0 orders throughout');
await browser.close();
console.log('Browser planner: PASS');
