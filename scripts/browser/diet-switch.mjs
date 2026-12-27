// Changing the saved diet from the chat: clear commands change it, wishes ask first, a "no" keeps it.
// How to run: scripts/browser/README.md
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
async function open(diet, viewport = { width: 1366, height: 768 }) {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/login`);
  await page.evaluate(async ({ tag, pw, diet }) => {
    const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `ds-${tag}@example.test`, password: pw, name: 'Guest', address: 'Bengaluru', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet, allergens: ['peanut'] }) });
    if (!s.ok) throw new Error(`signup ${s.status}`);
  }, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex'), diet });
  await page.goto(`${BASE}/chat`);
  await page.locator('.moving-menu').waitFor({ timeout: 20000 });
  const api = (path) => page.evaluate(async (u) => (await fetch(u)).json(), path);
  return { page, api, saved: async () => (await api('/api/profile')).profile,
    say: async (t) => { await page.getByLabel('Message Genie').fill(t); await page.getByRole('button', { name: 'Send' }).click(); },
    shot: async (n) => { if (process.env.SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } } };
}
const NONVEG = /Chicken|Mutton|Fish|Crab|Prawn|Rogan/;

{ // Asks first, "yes" changes it, dishes suit the new diet, and a tap previews that exact dish.
  const a = await open('veg');
  await a.say('I want to order non-veg');
  await a.page.getByText('Would you like me to change it to').waitFor();
  assert.equal((await a.saved()).diet, 'veg', 'asking changes nothing');
  await a.shot('diet-ask');
  await a.say('yes');
  await a.page.getByText("Done! I've changed your preference from").waitFor();
  const p = await a.saved();
  assert.deepEqual([p.diet, p.allergens], ['nonveg', ['peanut']], 'saved, allergies kept');
  await a.page.getByText(/^Non-veg · Bengaluru/).waitFor();
  const tiles = a.page.getByRole('list', { name: 'Dishes you can order now' }).getByRole('button');
  const names = await tiles.allInnerTexts();
  assert.ok(names.length >= 3 && names.every((n) => NONVEG.test(n)), `non-veg dishes: ${names}`);
  await a.shot('diet-done');
  await tiles.first().click();
  await a.page.getByRole('button', { name: /^Confirm order/ }).waitFor({ timeout: 20000 });
  assert.match((await a.api('/api/cart')).items[0].dish_name, NONVEG);
  assert.equal((await a.api('/api/orders')).orders.length, 0);
  console.log(`[OK] "I want to order non-veg" asked first; yes saved it and showed ${names.length} dishes; a tap previewed one`);
}
{ // "no", an unrelated reply and a negation all keep the diet.
  const a = await open('veg');
  await a.say('show me non veg items'); await a.page.getByRole('button', { name: 'Stay Veg' }).click();
  await a.page.getByText('your preference stays').waitFor();
  await a.say('show me non veg items'); await a.page.getByRole('button', { name: 'Switch to Non-veg' }).waitFor();
  await a.say('what is the time?'); await a.page.waitForFunction(() => !document.querySelector('.cooking'));
  await a.say('yes'); await a.page.waitForTimeout(2500);
  assert.equal((await a.saved()).diet, 'veg');
  console.log('[OK] "Stay Veg", or talking about something else, keeps the saved diet; a later "yes" does not change it');
}
{ // A clear command changes it directly, both ways.
  const a = await open('jain', { width: 390, height: 844 });
  await a.say('I want to change from Jain to being a non-veg');
  await a.page.getByText("Done! I've changed your preference from").waitFor();
  assert.equal((await a.saved()).diet, 'nonveg');
  await a.page.waitForTimeout(1500);
  const seen = await a.page.getByRole('list', { name: 'Dishes you can order now' }).last().getByRole('button').last().boundingBox();
  assert.ok(seen && seen.y > 120 && seen.y < 844, `the answer is in view on a phone (y=${seen?.y})`);
  await a.shot('diet-phone');
  await a.say('change my diet to jain');
  await a.page.getByText("Done! I've changed your preference from").nth(1).waitFor();
  assert.equal((await a.saved()).diet, 'jain');
  assert.ok(!(await a.page.getByRole('list', { name: 'Dishes you can order now' }).last().getByRole('button').allInnerTexts()).some((n) => NONVEG.test(n) || /Egg/.test(n)));
  await a.say('change my diet to jain'); await a.page.getByText('Your preference is already').waitFor();
  assert.ok(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  console.log('[OK] Jain → Non-veg → Jain by command, saved each time');
}
{ // A blocked dish is still refused; the switch is offered, and only the button changes the diet.
  const a = await open('veg');
  await a.say('I want butter chicken');
  await a.page.getByRole('button', { name: 'Switch to Non-veg' }).waitFor({ timeout: 20000 });
  assert.equal((await a.api('/api/cart')).items.length, 0); assert.equal((await a.saved()).diet, 'veg');
  await a.shot('diet-dish');
  await a.page.getByRole('button', { name: 'Switch to Non-veg' }).click();
  await a.page.getByText('Let me look for what you asked.').waitFor();
  await a.page.waitForFunction(() => !document.querySelector('.cooking'), null, { timeout: 20000 }); await a.page.waitForTimeout(500);
  assert.equal((await a.saved()).diet, 'nonveg'); assert.equal((await a.api('/api/orders')).orders.length, 0);
  await a.shot('diet-dish-after');
  console.log('[OK] butter chicken for a vegetarian: refused, switch offered; after it the request was asked again');
}
{ // Switching away from non-veg: a dish already in the cart can no longer be ordered.
  const a = await open('nonveg');
  const m = (await a.api('/api/suggestions')).menu.find((x) => x.from_inr !== null && NONVEG.test(x.dish));
  await a.page.evaluate(async (id) => fetch('/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dish_id: id, quantity: 1, mode: 'set' }) }), m.dish_id);
  await a.page.reload(); await a.page.locator('.moving-menu').waitFor();
  await a.say('change my preference to veg'); await a.page.getByText('is checked again before you can order').waitFor();
  await a.say('Preview my order'); await a.page.waitForFunction(() => !document.querySelector('.cooking')); await a.page.waitForTimeout(800);
  assert.equal(await a.page.getByRole('button', { name: /^Confirm order/ }).count(), 0, 'no confirm button for a blocked dish');
  assert.equal((await a.api('/api/orders')).orders.length, 0);
  console.log(`[OK] after switching to Veg, ${m.dish_name} in the cart cannot be previewed or ordered`);
}
assert.deepEqual(errors, []);
await browser.close();
console.log('Browser diet switch: PASS');
