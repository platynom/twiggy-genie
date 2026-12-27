// Layout at common screen sizes. Mock provider, disposable accounts. How to run: scripts/browser/README.md
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const results = [];
for (const width of [360, 390, 768, 1440]) {
  const ctx = await b.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.evaluate(async (pw) => { await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `rw-${pw.slice(0,8)}@example.test`, password: pw, name: 'R', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }) }); }, crypto.randomBytes(12).toString('hex'));
  const overflow = async (label) => {
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    results.push(`${width}px ${label}: ${o.sw <= o.cw ? 'ok' : `OVERFLOW ${o.sw}>${o.cw}`}`);
    return o.sw <= o.cw;
  };
  await page.goto(`${BASE}/chat`);
  await page.getByRole('heading', { name: 'Live Cart' }).waitFor({ timeout: 20000 });
  await overflow('chat');
  // Keyboard: the planner chip is reachable and shows a visible focus ring.
  await page.getByLabel('Message Genie').fill('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy');
  await page.getByLabel('Message Genie').press('Enter');
  const card = page.getByRole('region', { name: 'Plan a meal' });
  await card.getByText(/Checked \d+ open restaurants/).waitFor({ timeout: 30000 });
  await overflow('chat + plan card');
  await page.locator('form button[type=submit]', { hasText: 'Send' }).waitFor({ timeout: 15000 });
  await page.getByLabel('Message Genie').fill('Find a mild vegetarian meal under ₹350');
  await page.getByLabel('Message Genie').press('Enter');
  try { await page.getByText(/order preview from/).last().waitFor({ timeout: 30000 }); }
  catch (e) { console.log('DEBUG', width, (await page.locator('main').innerText()).slice(0, 1800)); throw e; }
  await page.getByText('Why this?').last().click();
  await page.getByText('What the assistant saw').last().click();
  await overflow('chat + both disclosures');
  // Mic and read-aloud still present.
  assert.equal(await page.getByRole('button', { name: /^Speak your order$|^Stop listening$/ }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /^Read replies aloud$|^Stop reading replies aloud$/ }).count(), 1);
  await card.getByRole('button', { name: 'Start a group with this plan' }).click();
  await page.waitForURL(/\/groups\/grp_/, { timeout: 20000 });
  await page.getByRole('list', { name: 'Menu' }).waitFor();
  await overflow('group page');
  await page.getByRole('button', { name: 'Create invite link' }).click();
  await page.getByLabel('Invite link').waitFor();
  await overflow('group page + invite');
  await page.goto(`${BASE}/connect`);
  await page.getByText('Try your cart in another assistant').waitFor({ timeout: 15000 });
  await overflow('connect');
  await page.goto(`${BASE}/groups/join`);
  await page.waitForTimeout(1500);
  await overflow('join');
  if (width === 390) {
    await page.goto(`${BASE}/chat`);
    await page.getByRole('heading', { name: 'Live Cart' }).waitFor();
    await page.getByRole('button', { name: 'Plan a meal' }).focus();
    const ring = await page.evaluate(() => { const el = document.activeElement; const s = getComputedStyle(el); return { tag: el.tagName, outline: s.outlineStyle, shadow: s.boxShadow }; });
    results.push(`390px focus on "Plan a meal": ${ring.tag} outline=${ring.outline} shadow=${ring.shadow !== 'none'}`);
    await page.screenshot({ path: '/tmp/twiggy-mobile-390-chat.png' });
  }
  await ctx.close();
}
console.log(results.join('\n'));
await b.close();
