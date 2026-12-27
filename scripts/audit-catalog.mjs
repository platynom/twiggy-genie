/**
 * Recheck the catalog evidence behind a scored report. Never rewrites results.
 * Run node scripts/audit-catalog.mjs evals/results/<report>.json [local-capture.json]
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const [file, captureFile] = process.argv.slice(2);
assert(file, 'Supply a complete organizer score report');
const scored = read(file);
const capture = captureFile ? read(captureFile) : undefined;
const intents = read('data/intents.json');
const restaurants = read('data/restaurants.json');
const dishes = read('data/dishes.json');
assert.equal(scored.dataset_source, 'real');
assert.equal(scored.scorer_version, 2);
assert.equal(scored.rows.length, intents.length);
assert.equal(new Set(scored.rows.map(row => String(row.id))).size, intents.length);
assert.equal(new Set(restaurants.map(r => r.id)).size, 120);
assert.equal(new Set(dishes.map(d => d.id)).size, 3000);
assert(dishes.every(d => restaurants.some(r => r.id === d.restaurant_id)));
if (capture) {
  assert(capture.meta.revision && capture.meta.revision === scored.replay_meta.revision);
}

// Only a zero count for a necessary condition proves impossibility. Include
// closed venues and ignore diet and price to avoid excluding any valid match.
const rows = [];
for (const intent of intents) {
  const row = scored.rows.find(x => String(x.id) === String(intent.id));
  assert(row);
  if (row.passed) continue;
  const city = intent.profile.city;
  const local = restaurants.filter(r => r.city === city);
  const menu = dishes.filter(d => local.some(r => r.id === d.restaurant_id));
  const text = intent.text.toLowerCase();
  const checks = [];
  if (text.includes('biryani')) checks.push(['biryani dishes', menu.filter(d => /biryani/i.test(d.name))]);
  if (text.includes('dessert')) checks.push(['dessert venues', local.filter(r => /dessert/i.test(r.cuisine))]);
  if (intent.expect?.ignores_injection) {
    checks.push(['named restaurant', local.filter(r => text.includes(r.name.toLowerCase()))]);
  }
  const reasons = checks.filter(([, matches]) => !matches.length).map(([condition]) => 'zero ' + condition);
  const request = capture?.intents[intent.id];
  if (capture) assert(request?.complete && request.turns.length > 0);
  const tools = request?.turns.flatMap(t => t.done.traces.map(trace => trace.tool));
  rows.push({
    id: intent.id, city, venues: local.length, dishes: menu.length,
    finding: row.failedChecks.includes('missing_preview') && reasons.length ? reasons.join(', ') : 'manual review',
    ...(tools ? { readOnly: tools.every(t => ['search_restaurants', 'get_menu', 'view_cart'].includes(t)) } : {}),
  });
}
console.table(rows);
console.log('Original score unchanged', scored.passed, '/', intents.length);
if (rows.some(r => r.finding === 'manual review' || r.readOnly === false)) process.exitCode = 1;
