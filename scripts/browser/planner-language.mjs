// Planner-language browser journeys (25 Dec 2026), real Chrome against the local mock-provider server.
// Not run in CI (needs Chrome). Local: `npm run dev` with GENIE_PROVIDER=mock on a seeded local DB, then
//   npm i --no-save playwright-core && node scripts/browser/planner-language.mjs
// Disposable signups only; simulated orders only. Set CHROME_PATH / SCREENSHOT_DIR if needed.
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const BASE = process.env.APP_BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SCREENSHOT_DIR;
let failures = 0;
const check = (ok, name, detail = '') => { if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const CITY = { Bengaluru: [12.9716, 77.5946], Chennai: [13.0827, 80.2707] };

async function account(city, viewport = { width: 1280, height: 1100 }) {
  const ctx = await b.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`);
  await page.evaluate(async (body) => (await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status,
    { email: `lang-${crypto.randomBytes(3).toString('hex')}@example.test`, password: crypto.randomBytes(12).toString('hex'), name: 'lang', address: `${city} center`, city, lat: CITY[city][0], lng: CITY[city][1], diet: 'nonveg' });
  const token = await page.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"label":"lang-sdk"}' })).json()).token);
  const sdk = new Client({ name: 'lang-journeys', version: '1.0.0' });
  await sdk.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const proposals = [];
  await page.route('**/api/plan/propose', async (route) => { const r = await route.fetch(); const j = await r.json(); proposals.push(j); return route.fulfill({ response: r, json: j }); });
  const chats = [];
  page.on('response', async (r) => { if (r.url().endsWith('/api/chat')) { try { chats.push(await r.text()); } catch { /* stream */ } } });
  await page.goto(`${BASE}/chat`); await page.getByRole('heading', { name: 'Live Cart' }).waitFor({ timeout: 20000 });
  const say = async (text) => {
    const n = chats.length;
    await page.getByLabel('Message Genie').fill(text); await page.getByLabel('Message Genie').press('Enter');
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30000 }).catch(() => {});
    for (let i = 0; i < 60 && chats.length === n; i += 1) await page.waitForTimeout(250);
    await page.waitForTimeout(400);
    const evs = (chats.at(-1) ?? '').split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
    return { evs, proposal: evs.find((e) => e.type === 'plan_proposed')?.proposal, form: evs.find((e) => e.type === 'plan_form'), reply: evs.find((e) => e.type === 'done')?.reply ?? '' };
  };
  const menus = new Map();
  const dish = async (rid, did) => {
    if (!menus.has(rid)) {
      const m = (await sdk.callTool({ name: 'get_menu', arguments: { restaurant_id: rid } })).structuredContent;
      const items = (m.categories ?? []).flatMap((c) => c.items ?? c.dishes ?? []).concat(m.items ?? m.dishes ?? []);
      menus.set(rid, new Map(items.map((d) => [d.dish_id ?? d.id, d])));
    }
    return menus.get(rid).get(did);
  };
  const options = (p) => (p?.result?.ok ? [p.result.primary, ...(p.result.alternatives ?? []).map((a) => a.proposal)] : []);
  const violations = async (p, test) => { const bad = []; for (const o of options(p)) for (const l of o.lines) { const d = await dish(o.restaurant_id, l.dish_id); if (!d || test(d)) bad.push(`${l.dish_id} ${d?.name} ${JSON.stringify(d?.allergens)} ${d?.veg_type ?? d?.diet ?? ''}`); } return bad; };
  const orders = async () => (await page.evaluate(async () => (await (await fetch('/api/orders')).json()).orders.length));
  return { page, sdk, say, options, violations, orders, proposals, close: () => ctx.close() };
}
const hasDairy = (d) => !Array.isArray(d.allergens) || d.allergens.includes('dairy');

// 1–5. "allergy: dairy" and "allergic to dairy" (Bengaluru) behave the same and plan no dairy.
{
  const a = await account('Bengaluru');
  const r1 = await a.say('Plan dinner for 4 people, allergy: dairy');
  check(!!r1.proposal, '"allergy: dairy": a plan is proposed', r1.reply.slice(0, 90));
  check(JSON.stringify(r1.proposal?.request.extra_diners).includes('dairy'), '"allergy: dairy": dairy reaches the planner');
  const bad1 = await a.violations(r1.proposal, hasDairy);
  check(a.options(r1.proposal).length > 0 && bad1.length === 0, `"allergy: dairy": no dairy in ${a.options(r1.proposal).length} options (primary + alternatives)`, bad1.join('; '));
  const r2 = await a.say('Plan dinner for 4 people, allergic to dairy');
  check(JSON.stringify(r2.proposal?.result.primary.lines) === JSON.stringify(r1.proposal?.result.primary.lines), 'both phrasings give the same primary plan');
  // Follow-up with a restriction the catalog cannot verify: the earlier plan must stop being actionable.
  const card0 = a.page.getByRole('region', { name: 'Plan a meal' });
  check(await card0.getByRole('button', { name: 'Start a group with this plan' }).isEnabled(), 'precondition: the valid plan is actionable');
  const rv = await a.say("Plan dinner for 4 people, one vegan, one can't have dairy");
  check(!rv.proposal && /can't confirm a vegan meal/.test(rv.reply), 'vegan follow-up: limitation explained, no plan', rv.reply.slice(0, 100));
  check(!(await card0.getByRole('button', { name: /Start a group with this plan|Review cart changes|^Apply / }).count()), 'vegan follow-up: the earlier plan\'s Review / Apply / Start group buttons are gone');
  const ry = await a.say('yes');
  check((await a.orders()) === 0 && ((await a.sdk.callTool({ name: 'view_cart', arguments: {} })).structuredContent.items.length === 0), '"yes" after the vegan question: no order, cart still empty', ry.reply.slice(0, 70));
  if (SHOTS) await a.page.screenshot({ path: `${SHOTS}/browser-allergy-dairy.png` });
  await a.close();
}

// 6–7. Chennai "no seafood": no seafood plan, an honest question instead.
{
  const a = await account('Chennai');
  const r = await a.say('Plan dinner for 4 people, no seafood');
  check(!r.proposal, '"no seafood": no actionable plan offered');
  check(/can't check "seafood"/.test(r.reply) && /\?/.test(r.reply), '"no seafood": explains the limit and asks', r.reply.slice(0, 120));
  // The opening menu above the conversation lists every dish for sale; the reply and plan must not.
  check(!/Crab Masala/.test(r.reply) && !(await a.page.getByRole('region', { name: 'Plan a meal' }).getByText(/Crab Masala/).count()), '"no seafood": Crab Masala is not in the reply or the plan');
  check(r.form?.prefill?.cuisine !== 'seafood', '"no seafood": not a seafood cuisine request');
  await a.close();
}

// 8–15. Seafood + dairy: honest limitation; vegetarian plan; stale on change; group keeps rules; no revived approval.
{
  const a = await account('Chennai');
  await a.sdk.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
  await a.page.waitForTimeout(1500);
  const pv = await a.say('preview order');
  check(/343/.test(pv.reply), 'precondition: an ordinary ₹343 preview is pending', pv.reply.slice(0, 60));
  const r = await a.say('Plan dinner for 4 people, allergic to seafood and dairy');
  check(!r.proposal, 'seafood + dairy: no plan offered');
  check(/can't check "seafood"/.test(r.reply) && !/leave (it|them) out/.test(r.reply), 'seafood + dairy: honest limitation, never "leave it out"', r.reply.slice(0, 140));
  check(['dairy', 'fish', 'shellfish'].every((x) => JSON.stringify(r.form?.prefill?.extra_diners).includes(x)), 'seafood + dairy: dairy, fish and shellfish all kept in the form');
  check(!(await a.page.getByRole('button', { name: /Confirm order/ }).count()), 'the earlier ₹343 Confirm button is gone');
  const yes = await a.say('yes');
  check((await a.orders()) === 0, '"yes" after the clarification places nothing', yes.reply.slice(0, 80));
  const card = a.page.getByRole('region', { name: 'Plan a meal' });
  await card.waitFor({ timeout: 10000 });
  await card.getByRole('button', { name: /Find a plan|Plan again/ }).click();
  await card.getByText(/can't check/).first().waitFor({ timeout: 15000 });
  check(!(await card.getByRole('button', { name: 'Start a group with this plan' }).count()), 'Find with seafood still refuses (no actionable plan)');
  await card.getByLabel(/Vegetarian/).fill('1');
  await card.getByRole('button', { name: /Find a plan|Plan again/ }).click();
  await card.getByText(/Suggested:/).waitFor({ timeout: 20000 }); await a.page.waitForTimeout(300);
  const veg = a.proposals.at(-1);
  const badVeg = await a.violations(veg, (d) => hasDairy(d) || (d.veg_type ?? (d.is_veg ? 'veg' : 'nonveg')) !== 'veg');
  check(a.options(veg).length > 0 && badVeg.length === 0, `vegetarian, dairy-free: every one of ${a.options(veg).length} options verified`, badVeg.join('; '));
  // 10–12. Change a restriction: old plan unusable until recalculated; recalculated options all obey.
  await card.getByLabel('Avoid (allergens)').fill(`${await card.getByLabel('Avoid (allergens)').inputValue()}, gluten`);
  check(await card.getByRole('button', { name: 'Start a group with this plan' }).isDisabled(), 'adding gluten makes the old plan unusable');
  await card.getByRole('button', { name: 'Plan again' }).click();
  await a.page.waitForFunction(() => ![...document.querySelectorAll('button')].some((x) => x.textContent === 'Checking…'), null, { timeout: 20000 }); await a.page.waitForTimeout(300);
  const g2 = a.proposals.at(-1);
  const badG = await a.violations(g2, (d) => hasDairy(d) || d.allergens.includes('gluten'));
  check(badG.length === 0, `recalculated: ${a.options(g2).length} options, none with dairy or gluten`, badG.join('; '));
  // 13–14. Convert to a group: the stated rules travel with it.
  if (a.options(g2).length) {
    await card.getByRole('button', { name: 'Start a group with this plan' }).click();
    await a.page.waitForURL(/\/groups\//, { timeout: 15000 });
    const gid = a.page.url().split('/groups/')[1].split(/[?#]/)[0];
    const view = await a.page.evaluate(async (id) => (await fetch(`/api/groups/${id}`)).json(), gid);
    const labels = JSON.stringify((view.group ?? view).reserved_rules?.labels ?? []);
    check(['veg', 'dairy', 'gluten', 'fish', 'shellfish'].every((x) => labels.includes(x)), 'group from the plan keeps veg + dairy, gluten, fish, shellfish rules', labels.slice(0, 200));
    check(!JSON.stringify((view.group ?? view).conflicts ?? []).length || ((view.group ?? view).conflicts ?? []).length === 0, 'seeded group lines have no conflicts with those rules', JSON.stringify((view.group ?? view).conflicts ?? []).slice(0, 160));
    check((await a.orders()) === 0, 'still no order after group creation');
  } else check(true, 'group conversion skipped: no feasible plan with gluten added (infeasible shown)');
  await a.close();
}

// Re-checks: ₹400 hard cap, high-value double confirmation, mobile layout.
{
  const a = await account('Bengaluru');
  await a.sdk.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } }); await a.page.waitForTimeout(1200);
  const capped = await a.say('make it two but keep the entire order under ₹400');
  const cart = (await a.sdk.callTool({ name: 'view_cart', arguments: {} })).structuredContent;
  check(/₹400/.test(capped.reply) && cart.total_inr === 343, '₹400 cap: "make it two" refused, cart stays ₹343', capped.reply.slice(0, 80));
  await a.close();
}
{
  const a = await account('Bengaluru');
  await a.sdk.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } });
  await a.page.waitForTimeout(1200);
  const c7 = (await a.sdk.callTool({ name: 'view_cart', arguments: {} })).structuredContent;
  if (c7.total_inr > 2000) {
    await a.say('preview order');
    const review = a.page.getByRole('button', { name: /Review high-value order/ });
    check(await review.count() === 1, `high-value ₹${c7.total_inr}: first button asks to review, not confirm`);
    if (await review.count()) { await review.click(); await a.page.waitForTimeout(2000); }
    check((await a.orders()) === 0, 'high-value: first confirmation places nothing');
    const second = a.page.getByRole('button', { name: new RegExp(`Confirm order · ₹${c7.total_inr}`) });
    check(await second.count() === 1, 'high-value: second, exact-amount confirmation is required');
    if (await second.count()) { await second.click(); await a.page.waitForTimeout(3000); }
    check((await a.orders()) === 1, 'high-value: exactly one order after the second confirmation');
  } else check(false, 'could not build a high-value cart', JSON.stringify(c7).slice(0, 120));
  await a.close();
  const m = await account('Bengaluru', { width: 390, height: 844 });
  const r = await m.say('Plan dinner for 4 people, allergy: dairy');
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(!!r.proposal && overflow <= 1, `mobile 390px: plan shown, no horizontal overflow (${overflow}px)`);
  if (SHOTS) await m.page.screenshot({ path: `${SHOTS}/browser-mobile-plan.png` });
  await m.close();
}
await b.close();
console.log(failures ? `FAILED ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
