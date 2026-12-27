// The full demo script. Mock provider, disposable accounts. How to run: scripts/browser/README.md
// Rehearsal of docs/WOW_DEMO.md: host browser + SDK client (same account) + guest browser.
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const log = [];
const t0 = Date.now();
const markRaw = (s) => { const line = `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s  ${s}`; log.push(line); console.log(line); };
let sdkRef = null;
const mark = async (s) => { let total = '?'; try { if (sdkRef) total = (await sdkRef.callTool({ name: 'view_cart', arguments: {} })).structuredContent.total_inr; } catch {} markRaw(`${s}   [cart ₹${total}]`); };
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const host = await (await b.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
const guest = await (await b.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
const signup = async (page, who, extra = {}) => { await page.goto(`${BASE}/login`); return page.evaluate(async (body) => { const r = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.status; }, { email: `${who}-${crypto.randomBytes(3).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex'), name: who, address: 'Bengaluru City Center', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, diet: 'veg', ...extra }); };
// Prerequisites (not timed in the demo): disposable host + guest accounts, host token for the SDK client.
await signup(host, 'demo-host'); await signup(guest, 'demo-guest');
const token = await host.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"demo-sdk"}' })).json()).token);
const sdk = new Client({ name: 'demo-sdk-client', version: '1.0.0' });
await sdk.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
sdkRef = sdk;
await host.goto(`${BASE}/chat`); await host.getByRole('heading', { name: 'Live Cart' }).waitFor({ timeout: 20000 });
await guest.goto(`${BASE}/chat`);
const sc = (r) => r.structuredContent;

await mark('START');
await sdk.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
await mark('SDK client: add_to_cart D0001 x1');
await host.getByText('Cart updated elsewhere').waitFor({ timeout: 6000 });
await host.getByText('₹343').first().waitFor();
await mark('Genie page shows ₹343 + "Cart updated elsewhere"');
await host.getByLabel('Message Genie').fill('make it two'); await host.getByLabel('Message Genie').press('Enter');
await host.getByRole('button', { name: /Confirm order · ₹686/ }).waitFor({ timeout: 20000 });
await mark(`Genie: make it two -> preview ₹686; SDK view_cart total ₹${sc(await sdk.callTool({ name: 'view_cart', arguments: {} })).total_inr}`);
await host.getByText('Why this?').last().click(); await host.getByText('What the assistant saw').last().click();
await mark('expanded Why this? + What the assistant saw (withheld_untrusted_text)');
await host.getByRole('button', { name: 'Keep in cart' }).click();
await host.locator('form button[type=submit]', { hasText: 'Send' }).waitFor({ timeout: 15000 });
await mark('declined checkout (Keep in cart)');

await host.getByLabel('Message Genie').fill('4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy'); await host.getByLabel('Message Genie').press('Enter');
const card = host.getByRole('region', { name: 'Plan a meal' });
await card.getByText(/Suggested:/).waitFor({ timeout: 20000 });
await mark(`planner: ${(await card.locator('label').filter({ hasText: 'Suggested:' }).innerText()).replace(/\s+/g, ' ').slice(0, 160)}`);
await card.getByRole('button', { name: 'Start a group with this plan' }).click();
await host.waitForURL(/\/groups\/grp_/); const groupUrl = host.url();
await host.getByRole('button', { name: 'Create invite link' }).click();
const invite = await host.getByLabel('Invite link').inputValue();
await mark('group started from the plan; invite link created');
await guest.goto(invite); await guest.getByLabel('Display name for this group').fill('Ravi');
await guest.getByLabel(/Use my saved diet and allergies/).check(); await guest.getByRole('button', { name: 'Join group' }).click();
await guest.waitForURL(groupUrl);
await mark('guest joined in the second browser');
const rice = guest.getByRole('list', { name: 'Menu' }).locator('li', { hasText: 'D1201' });
await rice.getByRole('spinbutton').fill('1'); await rice.getByRole('button', { name: 'Request' }).click();
await host.getByText(/Ravi: 1× Jeera Rice/).waitFor({ timeout: 6000 });
await mark('guest requested 1x Jeera Rice D1201; host sees it');
await guest.getByLabel('Also avoid').fill('dairy'); await guest.getByRole('button', { name: 'Save restrictions' }).click();
await host.getByRole('list', { name: 'Conflicts' }).getByText(/Paneer Butter Masala.*dairy/).waitFor({ timeout: 8000 });
await mark('guest added dairy -> host sees "Paneer Butter Masala: does not suit at least one diner (lists dairy)"');
await mark(`orders so far: ${(await host.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length))}`);
host.on('dialog', (d) => void d.accept());
await host.getByRole('button', { name: 'Suggest a plan that suits everyone' }).click();
const sug = host.getByLabel('Suggested plan'); await sug.waitFor();
await mark(`suggestion for everyone: ${(await sug.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
await sug.getByRole('button', { name: /Use this plan/ }).click();
await host.waitForTimeout(1500);
for (let i = 0; i < 4; i += 1) {
  const row = host.getByRole('list', { name: 'Requests' }).locator('li', { hasText: /not on this restaurant|does not suit/ }).first();
  if (!(await row.count())) break; await row.getByRole('button', { name: /Decline|Remove/ }).click(); await host.waitForTimeout(800);
}
await mark('host adopted the plan; resolved remaining conflicts explicitly');
const hostVersion = (await host.locator('main header').getByText(/ · v\d+$/).innerText()).match(/v\d+/)[0];
await guest.getByRole('button', { name: `I'm happy with ${hostVersion}` }).waitFor({ timeout: 8000 }); // guest page catches up on its next poll
try { await guest.getByRole('button', { name: `I'm happy with ${hostVersion}` }).click({ timeout: 10000 }); }
catch (e) { console.log('GUEST', (await guest.locator('aside').innerText()).slice(0, 600)); console.log('HOSTREQ', (await host.locator('main').innerText()).slice(0, 1500)); throw e; }
await host.getByRole('button', { name: /Approve v\d+/ }).waitFor();
const portionBox = host.getByLabel('Portion check');
if (await portionBox.count()) { await mark(`portion check: ${(await portionBox.innerText()).replace(/\s+/g, ' ')}`); await portionBox.getByRole('checkbox').check(); }
await host.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent?.startsWith('Approve') && !b.disabled), null, { timeout: 8000 });
await host.getByRole('button', { name: /Approve v\d+/ }).click();
await mark('guest ready; host approved (froze) the revision');
await host.getByRole('button', { name: 'Review import into my cart' }).click();
await host.getByLabel('Import review').waitFor();
await host.getByRole('button', { name: /Replace my cart with this|Apply to my cart/ }).waitFor();
await mark(`import review: ${(await host.getByLabel('Import review').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
await host.getByRole('button', { name: /Replace my cart with this|Apply to my cart/ }).click();
await host.getByText(/group order imported into your cart/).waitFor({ timeout: 10000 });
await mark('host replaced the R001 cart with the group order (explicit); no order placed');
await host.goto(`${BASE}/chat`); await host.getByText(/imported group order/).waitFor({ timeout: 15000 });
await host.getByLabel('Message Genie').fill('preview order'); await host.getByLabel('Message Genie').press('Enter');
const confirm = host.getByRole('button', { name: /Confirm order|Review high-value order/ }); await confirm.waitFor({ timeout: 20000 });
await mark(`preview + receipt: ${await confirm.innerText()}`);
await confirm.click();
await host.getByText(/placed with/).first().waitFor({ timeout: 20000 });
const orderId = (await host.getByText(/placed with/).first().innerText()).match(/ord-[a-z0-9-]+/)[0];
await mark(`confirmed: ${orderId}`);
await mark(`SDK client track_order: ${sc(await sdk.callTool({ name: 'track_order', arguments: { order_id: orderId } })).status}`);
await guest.getByText('Order placed.').waitFor({ timeout: 8000 });
await mark('guest page: "Order placed." (no order id)');
await sdk.close(); await b.close();
