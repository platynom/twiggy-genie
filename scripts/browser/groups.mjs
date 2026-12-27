// Shared-link group ordering. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Two-browser check for Slice 5: host plans -> starts a group -> invites; a logged-out guest opens the
// link, signs up, returns, joins, requests, adds a dairy rule; host resolves, approves, imports,
// confirms in chat; guest sees "Order placed". A third account cannot see the group.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctxOpts = { viewport: { width: 1280, height: 1300 } };
const hostCtx = await browser.newContext(ctxOpts);
const guestCtx = await browser.newContext(ctxOpts);
const strangerCtx = await browser.newContext(ctxOpts);
const host = await hostCtx.newPage();
const guest = await guestCtx.newPage();
const pw = () => crypto.randomBytes(12).toString('hex');
const tag = crypto.randomBytes(3).toString('hex');

async function apiSignup(page, label, extra = {}) {
  await page.goto(`${BASE}/login`);
  await page.evaluate(async (body) => {
    const r = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`signup ${r.status}`);
  }, { email: `${label}-${tag}@example.test`, password: pw(), name: `${label} ${tag}`, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg', ...extra });
}

// Host: plan in chat, start a group from it.
await apiSignup(host, 'host');
await host.goto(`${BASE}/chat`);
await host.getByLabel('Message Genie').fill('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy');
await host.getByRole('button', { name: 'Send' }).click();
const card = host.getByRole('region', { name: 'Plan a meal' });
await card.getByRole('button', { name: 'Start a group with this plan' }).click();
await host.waitForURL(/\/groups\/grp_/, { timeout: 20000 });
const groupUrl = host.url();
await host.getByRole('button', { name: 'Create invite link' }).click();
const inviteUrl = await host.getByLabel('Invite link').inputValue();
assert.match(inviteUrl, /\/groups\/join#t=[A-Za-z0-9_-]{30,}$/);
console.log('[OK] host started a group from the plan and created an invite link (secret in #fragment only)');

// Guest: logged out -> invite -> sign up via the real form -> back to the invite -> join.
await guest.goto(inviteUrl);
await guest.getByText(/invited you to a group order/).waitFor({ timeout: 15000 });
assert.equal(new URL(guest.url()).hash, '', 'secret removed from the address bar');
await guest.getByRole('link', { name: 'sign up', exact: true }).click();
await guest.waitForURL(/\/signup\?next=/);
await guest.getByLabel('Name').fill(`Guest ${tag}`);
await guest.getByLabel('Email').fill(`guest-${tag}@example.test`);
await guest.getByLabel('Password (min 8 chars)').fill(pw());
await guest.getByRole('button', { name: 'Sign up' }).click();
await guest.waitForURL(/\/groups\/join$/, { timeout: 20000 });
await guest.getByLabel('Display name for this group').fill('Ravi');
await guest.getByLabel(/Use my saved diet and allergies/).check();
await guest.getByRole('button', { name: 'Join group' }).click();
await guest.waitForURL(/\/groups\/grp_/, { timeout: 20000 });
assert.equal(guest.url(), groupUrl);
console.log('[OK] logged-out guest opened the link, signed up with the real form, was returned to the invite, joined explicitly');

// Guest requests a dish; host page shows it within 6 s via polling (no reload).
const menu = guest.getByRole('list', { name: 'Menu' });
const firstSafe = menu.locator('li', { hasText: 'suits everyone' }).first();
const dishName = (await firstSafe.innerText()).match(/^(.*?) D\d{4}/)[1].trim();
await firstSafe.getByRole('spinbutton').fill('1');
const t0 = Date.now();
await firstSafe.getByRole('button', { name: 'Request' }).click();
await host.getByText(new RegExp(`Ravi: 1× ${dishName.replace(/[()]/g, '.')}`)).waitFor({ timeout: 6000 });
console.log(`[OK] host page showed the guest's request after ${Date.now() - t0} ms without a reload`);

// Refresh restores the draft for the guest.
await guest.reload();
await guest.getByText(/Ravi: 1×/).waitFor({ timeout: 10000 });
console.log('[OK] refresh restores the draft');

// Guest adds a dairy rule; the host sees the paneer conflict.
await guest.getByLabel('Also avoid').fill('dairy');
await guest.getByRole('button', { name: 'Save restrictions' }).click();
await host.getByRole('list', { name: 'Conflicts' }).getByText(/dairy/).first().waitFor({ timeout: 8000 });
await host.screenshot({ path: '/tmp/twiggy-slice5-host-conflict.png' });
console.log('[OK] guest dairy restriction surfaced as an explicit conflict on the host page');

// Host resolves conflicts explicitly (decline guest's, remove own).
for (let i = 0; i < 6; i += 1) {
  const conflicted = host.getByRole('list', { name: 'Requests' }).locator('li', { hasText: /does not suit at least one diner/ });
  if ((await conflicted.count()) === 0) break;
  const row = conflicted.first();
  const btn = row.getByRole('button', { name: /Remove|Decline/ });
  await btn.click();
  await host.waitForTimeout(800);
}
assert.equal(await host.getByRole('list', { name: 'Conflicts' }).count(), 0, 'conflicts resolved');

// Third account cannot see the group.
const stranger = await strangerCtx.newPage();
await apiSignup(stranger, 'stranger');
await stranger.goto(groupUrl);
await stranger.getByText("This group isn't available to you.").waitFor({ timeout: 10000 });
console.log('[OK] an unrelated signed-in account sees no group data');

// Guest ready -> host approve -> import -> chat checkout.
await guest.getByRole('button', { name: /I'm happy with v\d+/ }).click();
await host.getByRole('button', { name: /Approve v\d+/ }).waitFor();
const portionBox = host.getByLabel('Portion check');
if (await portionBox.count()) {
  if (!(await host.getByRole('button', { name: /Approve v\d+/ }).isDisabled())) throw new Error('Approve must stay disabled until the portion difference is accepted');
  console.log(`[OK] portion check shown and Approve blocked: ${(await portionBox.innerText()).replace(/\s+/g, ' ')}`);
  await portionBox.getByRole('checkbox').check();
}
await host.waitForFunction(() => !document.querySelector('button[disabled]')?.textContent?.startsWith('Approve'), null, { timeout: 8000 });
await host.getByRole('button', { name: /Approve v\d+/ }).click();
await host.getByRole('button', { name: 'Review import into my cart' }).click();
await host.getByRole('button', { name: /Apply to my cart|Replace my cart with this/ }).click();
try {
  await host.getByText(/Web action: group order imported into your cart/).waitFor({ timeout: 10000 });
} catch (e) {
  await host.screenshot({ path: '/tmp/twiggy-slice5-debug.png' });
  console.log('DEBUG', (await host.locator('main').innerText()).slice(0, 1500));
  throw e;
}
const ordersBefore = await host.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length);
assert.equal(ordersBefore, 0, 'ready/approve/import never place an order');
console.log('[OK] guest ready -> host approved -> imported into the host cart; 0 orders so far');

await host.goto(`${BASE}/chat`);
await host.getByText(/Your cart holds an imported group order/).waitFor({ timeout: 15000 });
await host.getByLabel('Message Genie').fill('preview order');
await host.getByRole('button', { name: 'Send' }).click();
const confirm = host.getByRole('button', { name: /Confirm order|Review high-value order/ });
await confirm.waitFor({ timeout: 20000 });
await confirm.click();
await host.getByText(/Order \*?\*?ord-|placed with/).first().waitFor({ timeout: 20000 });
console.log('[OK] host previewed and confirmed in chat; order placed');

await guest.getByText('Order placed.').waitFor({ timeout: 8000 });
assert.equal(await guest.getByText(/ord-/).count(), 0, 'guest must not see the order id');
await guest.screenshot({ path: '/tmp/twiggy-slice5-guest-ordered.png' });
console.log('[OK] guest page shows only "Order placed" (no order id)');
const guestOrders = await guest.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length);
assert.equal(guestOrders, 0);
await browser.close();
console.log('Browser groups: PASS');
