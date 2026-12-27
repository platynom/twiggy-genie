// Every way to open the meal planner must put it on screen. How to run: scripts/browser/README.md
// Mock provider, disposable accounts, normal laptop and phone sizes (the planner used to open below the fold).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let failed = 0;
for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 780 }]) {
  const page = await (await browser.newContext({ viewport })).newPage();
  const size = `${viewport.width}x${viewport.height}`;
  await page.goto(`${BASE}/login`);
  await page.evaluate(async ({ tag, pw }) => {
    const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `pb-${tag}@example.test`, password: pw, name: 'Planner', address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg' }) });
    if (!s.ok) throw new Error(`signup ${s.status}`);
  }, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex') });
  const card = page.getByRole('region', { name: 'Plan a meal' });
  const chip = page.getByRole('button', { name: 'Plan a meal' });
  const header = page.getByRole('link', { name: 'Meal planner' });
  const fresh = async () => { await page.goto(`${BASE}/chat`); await chip.waitFor({ timeout: 20000 }); await page.waitForTimeout(500); };
  const visible = async (label) => {
    try {
      await card.waitFor({ timeout: 4000 });
      await page.waitForTimeout(900);
      const box = await card.getByLabel('Portions', { exact: true }).boundingBox();
      const input = await page.getByLabel('Message Genie').boundingBox();
      assert.ok(box && box.y >= 56 && box.y + box.height <= input.y, `Portions field is off screen (y=${box?.y})`);
      console.log(`[OK] ${size} ${label}`);
    } catch (e) { failed++; console.log(`[FAIL] ${size} ${label}: ${String(e.message).split('\n')[0]}`); }
  };
  await fresh(); await chip.click(); await visible('"Plan a meal" on an empty chat');
  await fresh(); await header.click(); await visible('"Meal planner" in the top bar, already on the chat page');
  if (await card.count()) { await card.getByRole('button', { name: 'Close' }).click(); await header.click(); await visible('top bar again after closing'); }
  await fresh();
  await page.getByLabel('Message Genie').fill('Find me a veg dinner under 300');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByText(/Tool trace/).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  await chip.click(); await visible('"Plan a meal" after a conversation');
  await page.goto(`${BASE}/connect`); await header.click(); await visible('top bar from another page');
  if (await card.count()) {
    await card.getByLabel('Portions', { exact: true }).fill('4');
    await card.getByLabel('Total cap (₹)', { exact: true }).fill('1600');
    await card.getByRole('button', { name: 'Find a plan' }).click();
    await card.getByText(/Checked \d+ open restaurants in Bengaluru/).waitFor({ timeout: 15000 });
    console.log(`[OK] ${size} the opened planner finds a plan`);
  }
}
await browser.close();
if (failed) { console.log(`Browser planner buttons: FAIL (${failed})`); process.exit(1); }
console.log('Browser planner buttons: PASS');
