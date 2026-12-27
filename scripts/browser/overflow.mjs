// No sideways scrolling. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Horizontal overflow and key-control visibility at the requested widths (local mock server).
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const WIDTHS = [1920, 1440, 1366, 1280, 1024, 860, 768, 430, 390, 375, 360, 320];
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fail = 0;
const ctx0 = await b.newContext();
const p0 = await ctx0.newPage();
await p0.goto(`${BASE}/login`);
const creds = { email: `ovf-${crypto.randomBytes(3).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex') };
await p0.evaluate(async (body) => (await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status,
  { ...creds, name: 'Overflow Tester', address: 'MG Road, Bengaluru', city: 'Bengaluru', lat: 12.97, lng: 77.59, diet: 'veg' });
const cookies = await ctx0.cookies();
for (const w of WIDTHS) {
  const ctx = await b.newContext({ viewport: { width: w, height: w < 500 ? 780 : 900 } });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  const res = [];
  for (const path of ['/', '/chat', '/chat?plan=1', '/connect', '/profile', '/login']) {
    await page.goto(`${BASE}${path}`); await page.waitForTimeout(path.startsWith('/chat') ? 1800 : 600);
    const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    let extra = '';
    if (path.startsWith('/chat')) {
      const send = await page.getByRole('button', { name: 'Send' }).boundingBox();
      const composer = await page.getByLabel('Message Genie').boundingBox();
      const vh = page.viewportSize().height;
      const okComposer = send && composer && send.y + send.height <= vh && send.x + send.width <= w;
      if (!okComposer) { fail++; extra = ' composer-hidden'; }
    }
    if (o > 1) fail++;
    res.push(`${path}:${o}${extra}`);
  }
  console.log(String(w).padStart(5), res.join('  '));
  await ctx.close();
}
await b.close();
console.log(fail ? `FAILED ${fail}` : 'ALL PASS (no horizontal overflow; composer and Send visible)');
process.exit(fail ? 1 : 0);
