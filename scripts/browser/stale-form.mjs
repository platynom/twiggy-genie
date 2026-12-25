// Fix 8 browser check: a PlanCard proposal is only actionable for the exact inputs it was computed for.
// Not run in CI (needs Chrome). Local: start `npm run dev` with GENIE_PROVIDER=mock, then
//   npm i --no-save playwright-core && node scripts/browser/stale-form.mjs
// Set CHROME_PATH if Chrome is not at /usr/bin/google-chrome. Uses a disposable signup; places no order.
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
let failures = 0;
const check = (ok, name, detail = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await b.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
await page.goto(`${BASE}/login`);
await page.evaluate(async (body) => (await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status,
  { email: `stale-${crypto.randomBytes(3).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex'), name: 'stale', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' });
const token = await page.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"stale-sdk"}' })).json()).token);
const sdk = new Client({ name: 'stale-form-check', version: '1.0.0' });
await sdk.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const menuAllergens = new Map();
const allergensOf = async (restaurantId, dishId) => {
  if (!menuAllergens.has(restaurantId)) {
    const m = (await sdk.callTool({ name: 'get_menu', arguments: { restaurant_id: restaurantId } })).structuredContent;
    const items = (m.categories ?? []).flatMap((c) => c.items ?? c.dishes ?? []).concat(m.items ?? m.dishes ?? []);
    menuAllergens.set(restaurantId, new Map(items.map((d) => [d.dish_id ?? d.id, d.allergens])));
  }
  return menuAllergens.get(restaurantId).get(dishId);
};

// Capture every propose response so the check reads the real options, not the rendered text.
const responses = [];
let mode = 'pass';
await page.route('**/api/plan/propose', async (route) => {
  if (mode === 'fail') { mode = 'pass'; return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error_code: 'INTERNAL', message: 'Simulated failure' }) }); }
  const delay = mode === 'slow' ? 4000 : 0; mode = 'pass';
  const r = await route.fetch(); const body = await r.json(); responses.push(body);
  if (delay) await new Promise((res) => setTimeout(res, delay));
  return route.fulfill({ response: r, json: body });
});

await page.goto(`${BASE}/chat`); await page.getByRole('heading', { name: 'Live Cart' }).waitFor({ timeout: 20000 });
await page.getByLabel('Message Genie').fill('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy'); await page.getByLabel('Message Genie').press('Enter');
const card = page.getByRole('region', { name: 'Plan a meal' });
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 });
const startBtn = card.getByRole('button', { name: 'Start a group with this plan' });
const reviewBtn = card.getByRole('button', { name: 'Review cart changes' });
const stale = card.getByText(/You changed the inputs/);
const suggested = (await card.locator('label').filter({ hasText: 'Suggested:' }).innerText()).replace(/\s+/g, ' ');
check(/paneer/i.test(suggested), 'initial Jain + peanut proposal includes a paneer dish', suggested.slice(0, 140));
check(await startBtn.isEnabled() && await reviewBtn.isEnabled(), 'fresh proposal: Review and Start group are enabled');

const avoid = card.getByLabel('Avoid (allergens)');
const optionsOf = (p) => (p?.result?.ok && p.result.primary ? [p.result.primary, ...(p.result.alternatives ?? []).map((a) => a.proposal)] : []);
async function allOmit(p, allergen) {
  for (const o of optionsOf(p)) for (const l of o.lines) {
    const a = await allergensOf(o.restaurant_id, l.dish_id);
    if (!Array.isArray(a) || a.includes(allergen)) return `${l.dish_id} at ${o.restaurant_id} lists ${JSON.stringify(a)}`;
  }
  return null;
}

// 1. Add dairy: the old (dairy) options must not be actionable.
await avoid.fill('peanut, dairy');
await stale.waitFor();
check(await stale.isVisible(), 'after adding dairy: stale notice shown');
check(await startBtn.isDisabled(), 'after adding dairy: Start group is blocked');
check(await reviewBtn.isDisabled(), 'after adding dairy: Review (and so Apply) is blocked');
check(await card.getByRole('button', { name: /^Apply |Replace my cart|Add to my current items/ }).count() === 0, 'after adding dairy: no apply button is rendered');

// 2. Recalculate: every option omits dairy.
const n1 = responses.length;
await card.getByRole('button', { name: 'Plan again' }).click();
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 });
await page.waitForTimeout(300);
const p2 = responses.at(-1);
check(responses.length === n1 + 1 && !(await stale.count()), 'recalculated proposal is fresh');
const bad2 = await allOmit(p2, 'dairy');
check(optionsOf(p2).length > 0 && bad2 === null, `every option omits dairy (${optionsOf(p2).length} options)`, bad2 ?? '');
check(await startBtn.isEnabled(), 'recalculated: Start group enabled again');

// 3. Lower cap: old options blocked; recalculated options all within the new cap (or "won't fit").
await card.getByLabel('Total cap (₹)').fill('400');
await stale.waitFor();
check(await startBtn.isDisabled() && await reviewBtn.isDisabled(), 'lower cap: actions blocked until replanned');
await card.getByRole('button', { name: 'Plan again' }).click();
await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent === 'Checking…'), null, { timeout: 20000 });
await page.waitForTimeout(300);
const p3 = responses.at(-1);
const over = optionsOf(p3).filter((o) => o.total_inr > 400);
check(over.length === 0, `lower cap: no option above ₹400 (${optionsOf(p3).length} options${p3?.result?.infeasible ? ', infeasible shown' : ''})`);

// Restore a feasible cap for the next cases.
await card.getByLabel('Total cap (₹)').fill('1000');
await card.getByRole('button', { name: 'Plan again' }).click();
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 }); await page.waitForTimeout(300);

// 4. Slow previous request: inputs change while it is in flight; its answer must arrive stale.
mode = 'slow';
await card.getByRole('button', { name: 'Plan again' }).click();
await page.waitForTimeout(300);
await avoid.fill('peanut, dairy, gluten');
await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent === 'Checking…'), null, { timeout: 20000 });
await page.waitForTimeout(300);
check(await stale.isVisible(), 'slow response for old inputs arrives marked stale');
check(await startBtn.isDisabled() && await reviewBtn.isDisabled(), 'slow response: Start group and Review stay blocked');

// 5. Failed recalculation must not reactivate the previous plan.
await avoid.fill('peanut, dairy');
await card.getByRole('button', { name: 'Plan again' }).click();
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 }); await page.waitForTimeout(300);
check(await startBtn.isEnabled(), 'precondition: a fresh proposal exists before the failure');
await avoid.fill('peanut, dairy, soy');
mode = 'fail';
await card.getByRole('button', { name: 'Plan again' }).click();
await card.getByRole('alert').waitFor({ timeout: 10000 });
await page.waitForTimeout(300);
check(await startBtn.count() === 0 || await startBtn.isDisabled(), 'failed recalculation: Start group not reactivated');
check(await reviewBtn.count() === 0 || await reviewBtn.isDisabled(), 'failed recalculation: Review not reactivated');
await avoid.fill('peanut, dairy');
check(await startBtn.count() === 0 || await startBtn.isDisabled(), 'reverting inputs after a failure does not revive the cleared plan');

// 6. "Keep" shows merged quantities, combined total and budget status.
await card.getByRole('button', { name: /Plan again|Find a plan/ }).click();
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 }); await page.waitForTimeout(300);
const primary = responses.at(-1).result.primary;
await sdk.callTool({ name: 'add_to_cart', arguments: { dish_id: primary.lines[0].dish_id, quantity: 1 } });
await page.getByText('Cart updated elsewhere').waitFor({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(1500);
await reviewBtn.click();
const merged = card.getByLabel('If added to current items');
await merged.waitFor({ timeout: 8000 });
const mergedText = (await merged.innerText()).replace(/\s+/g, ' ');
const expectTotal = primary.total_inr + primary.lines[0].unit_price_inr;
check(mergedText.includes(`${primary.lines[0].quantity + 1}×`), 'keep option shows the merged quantity', mergedText.slice(0, 160));
check(mergedText.includes(`₹${expectTotal}`), `keep option shows the combined total ₹${expectTotal}`);
check(/over|within|left|cap/i.test(mergedText), 'keep option shows budget status');
check(await card.getByRole('button', { name: `Add to my current items (₹${expectTotal})` }).count() === 1, 'keep action label carries the combined total');
check(await card.getByRole('button', { name: `Replace my cart with this plan (₹${primary.total_inr})` }).count() === 1, 'replace action label carries the plan total');
if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
check(((await page.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length))) === 0, 'no order was placed by any of this');

await sdk.close(); await b.close();
console.log(failures ? `FAILED ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
