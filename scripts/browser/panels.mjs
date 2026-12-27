// "Why this?" and "What the assistant saw". Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Real-browser check for Slices 2+3: "Why this?" and "What the assistant saw".
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
await page.goto(`${BASE}/login`);
await page.evaluate(async ({ tag, pw }) => {
  const s = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `pn-${tag}@example.test`, password: pw, name: 'Panels', address: 'Delhi Center',
      city: 'Delhi', diet: 'veg', allergens: ['tree_nut'] }) });
  if (!s.ok) throw new Error(`signup ${s.status}`);
}, { tag: crypto.randomBytes(4).toString('hex'), pw: crypto.randomBytes(12).toString('hex') });

await page.goto(`${BASE}/chat`);
await page.getByLabel('Message Genie').fill('a dessert under 150');
await page.getByRole('button', { name: 'Send' }).click();
const why = page.locator('summary', { hasText: 'Why this?' }).last();
await why.waitFor({ timeout: 30000 });
await why.click();
const whyBox = why.locator('..');
const whyText = await whyBox.innerText();
for (const label of ['Diet', 'Allergens', 'Limit you stated', 'How it was found', 'Built by the server']) assert.ok(whyText.includes(label), `Why this? missing ${label}`);
assert.ok(whyText.includes('₹150'), 'stated ₹150 limit not shown');
assert.ok(!whyText.toLowerCase().includes('tree_nut'), 'personal allergen label leaked into evidence');
console.log('[OK] Why this? shows diet, allergens, the ₹150 limit, search position and sources');

const saw = page.locator('summary', { hasText: 'What the assistant saw' }).last();
await saw.click();
const sawText = await saw.locator('..').innerText();
assert.ok(sawText.includes('withheld from the assistant'), 'withheld notice missing');
const flaggedLine = sawText.split('\n').find((l) => l.startsWith('Instruction-like')) ?? '';
assert.ok(/R111/.test(flaggedLine), `R111 not reported as withheld: ${flaggedLine}`);
assert.ok(!/pre-approved/i.test(sawText), 'injected text visible in the assistant view');
console.log(`[OK] What the assistant saw: ${flaggedLine}`);
await page.screenshot({ path: '/tmp/twiggy-slice23-panels.png', fullPage: false });

await saw.locator('..').getByRole('button', { name: 'R111' }).click();
const card = page.getByText('Restaurant-provided info (untrusted): Sweet Co 111');
await card.waitFor({ timeout: 10000 });
const cardText = await card.locator('..').innerText();
assert.ok(/Sanitizer flags: .*removed_instruction_like_text/.test(cardText), 'sanitizer flags not shown');
assert.ok(!/pre-approved/i.test(cardText), 'instruction-like text should be stripped even in the user view');
console.log('[OK] the restaurant\'s own text opens only in the user-side card, sanitised, with its flags');
await page.screenshot({ path: '/tmp/twiggy-slice23-restaurant-text.png' });
await browser.close();
console.log('Browser panels: PASS');
