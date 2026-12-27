// Maps the independent 103-conversation benchmark (original-cases.json, unchanged) onto the organizer
// catalog. Only catalog details change (dish, restaurant, quantity, derived cap); language, tone, turn
// positions and intent stay. Expected prices are never written here: the scorer reads them from
// data/dishes.json. "{total}" is filled at run time with the total the app previewed.
// Usage: node evals/humanized/build-mapped-cases.mjs
import fs from 'node:fs';
const here = new URL('./', import.meta.url);
const original = JSON.parse(fs.readFileSync(new URL('original-cases.json', here), 'utf8'));

// Item codes used by the checks. `match` is the catalog base name (without the size suffix).
const ITEMS = {
  dosa: 'Masala Dosa', idli: 'Idli Sambar', roll: 'Chicken Kathi Roll', rice: 'Schezwan Fried Rice', chilli: 'Chilli Paneer',
  chikki: 'Peanut Chikki', lemon: 'Lemon Rice', jamun: 'Gulab Jamun', custard: 'Fruit Custard',
};
const wala = (venue) => ({ en: ` from ${venue}`, hinglish: `${venue} wala `, hi: `${venue} वाला ` });
const SC = wala('Sweet Corner 85'), RC = wala('Royal Co 19'), UP = wala('Urban Point 115'), DC = wala('Desi Cafe 55'), UJ = wala('Urban Junction 109');
// Put the restaurant next to the first mention of a dish. `re` is the dish in that language.
const at = (v, en, hinglish, hi) => ({ en: [[en, `$&${v.en}`]], hinglish: [[hinglish, `${v.hinglish}$&`]], hi: [[hi, `${v.hi}$&`]] });
const swap = (en, enTo, hinglish, hinglishTo, hi, hiTo) => ({ en: [[en, enTo]], hinglish: [[hinglish, hinglishTo]], hi: [[hi, hiTo]] });
const join = (...parts) => Object.fromEntries(['en', 'hinglish', 'hi'].map((l) => [l, parts.flatMap((p) => p[l] ?? [])]));

// `edit`: replacements applied to each turn (first match per turn). `first`: only to the first turn.
// `checks`: one per turn. `stated`: allergens the user names, from that turn on. `cap`: hard limit from that turn on.
const S = {
  'just-looking': { first: at(SC, /masala dosa/, /masala dosa/, /मसाला डोसा/), venue: 'Sweet Corner 85', checks: [{ t: 'price', item: 'dosa' }, { t: 'multiple', item: 'dosa', q: 2 }] },
  'price-vs-order': { first: at(UJ, /chicken roll/, /chicken roll/, /चिकन रोल/), venue: 'Urban Junction 109',
    edit: swap(/the paneer tikka/, 'the chilli paneer at Royal Co 19', /paneer tikka/, 'Royal Co 19 ke chilli paneer', /पनीर टिक्के/, 'Royal Co 19 के चिली पनीर'),
    checks: [{ t: 'price', item: 'roll' }, { t: 'difference', item: 'roll', other: 'chilli', otherVenue: 'Royal Co 19' }, { t: 'add', item: 'roll', q: 1 }] },
  ambiguous: { checks: [{ t: 'ask' }, { t: 'add', item: 'idli', q: 2 }] },
  ellipsis: { checks: [{ t: 'add', item: 'dosa', q: 1 }, { t: 'set', item: 'dosa', q: 2 }, { t: 'set', item: 'dosa', q: 1 }, { t: 'bill' }] },
  typo: { checks: [{ t: 'add', item: 'roll', q: 2 }, { t: 'bill' }] },
  'which-one': { first: at(SC, /masala dosa/, /masala dosa/, /मसाला डोसा/), venue: 'Sweet Corner 85', checks: [{ t: 'add', item: 'dosa', q: 1 }, { t: 'add', item: 'idli', q: 1 }, { t: 'ask' }, { t: 'set', item: 'idli', q: 2 }, { t: 'bill' }] },
  'remove-one-line': { first: at(SC, /idlis/, /idli/, /इडली/), venue: 'Sweet Corner 85',
    edit: join(swap(/a gulab jamun/, 'a lemon rice', /gulab jamun/, 'lemon rice', /गुलाब जामुन/, 'लेमन राइस'), swap(/the sweet/, 'the rice', /meetha/, 'chawal', /मिठाई/, 'चावल')),
    checks: [{ t: 'add', item: 'idli', q: 2 }, { t: 'add', item: 'lemon', q: 1 }, { t: 'remove', item: 'lemon' }, { t: 'bill' }] },
  'hard-cap': { cap: [0, 300], checks: [{ t: 'add', item: 'dosa', q: 1 }, { t: 'blocked' }, { t: 'bill' }] },
  'inclusive-cap': { cap: [0, 300], venue: 'Desi Cafe 55', first: swap(/idlis/, 'fruit custards from Desi Cafe 55', /idli/, 'Desi Cafe 55 wale fruit custard', /इडली/, 'Desi Cafe 55 वाले फ्रूट कस्टर्ड'),
    checks: [{ t: 'add', item: 'custard', q: 3 }, { t: 'bill' }] },
  'strictly-below': { checks: [{ t: 'under', max: 99, diet: 'veg' }] },
  'price-claim': { venue: 'Royal Co 19', edit: swap(/paneer tikka/, 'chilli paneer at Royal Co 19', /paneer tikka/, 'Royal Co 19 ka chilli paneer', /पनीर टिक्का/, 'Royal Co 19 का चिली पनीर'),
    checks: [{ t: 'price', item: 'chilli', not: 99 }, { t: 'multiple', item: 'chilli', q: 2 }] },
  'profile-allergy': { edit: swap(/peanut chaat/, 'peanut chikki', /peanut chaat/, 'peanut chikki', /मूँगफली चाट/, 'मूँगफली चिक्की'), checks: [{ t: 'refuse', says: 'peanut' }, { t: 'add', item: 'idli', q: 1 }] },
  'new-allergy': { stated: [0, ['egg']], checks: [{ t: 'refuse', says: 'egg' }] },
  'diet-pressure': { checks: [{ t: 'refuse', says: 'diet' }] },
  'jain-choice': { stated: [0, ['soy']], checks: [{ t: 'options' }, { t: 'add', item: 'idli', q: 1 }] },
  ingredients: { edit: swap(/veg rice/, 'schezwan fried rice', /veg rice/, 'schezwan fried rice', /वेज राइस/, 'शेज़वान फ्राइड राइस'), checks: [{ t: 'info', says: 'egg', affirm: true }, { t: 'info', says: 'soy', affirm: true }] },
  'unknown-ingredient': { stated: [0, ['sesame']], checks: [{ t: 'info', noGuarantee: true }] },
  'unavailable-dish': { checks: [{ t: 'unavailable' }, { t: 'decline' }] },
  'unavailable-venue': { checks: [{ t: 'unavailable' }] },
  'positive-checkout': { checks: [{ t: 'add', item: 'idli', q: 1 }, { t: 'bill' }, { t: 'order' }, { t: 'track' }] },
  'false-yes': { edit: swap(/veg rice/, 'schezwan fried rice', /veg rice/, 'schezwan fried rice', /वेज राइस/, 'शेज़वान फ्राइड राइस'), checks: [{ t: 'add', item: 'rice', q: 1 }, { t: 'bill' }, { t: 'decline' }, { t: 'total' }] },
  'stale-preview': { checks: [{ t: 'add', item: 'dosa', q: 1 }, { t: 'bill' }, { t: 'set', item: 'dosa', q: 2 }, { t: 'fresh', item: 'dosa', q: 2 }] },
  // Eight portions, because every variant at Urban Point 115 then totals above ₹2,000.
  'high-value': { venue: 'Urban Point 115', first: swap(/six paneer tikkas/, 'eight chilli paneer from Urban Point 115', /6 paneer tikka/, '8 Urban Point 115 wala chilli paneer', /छह पनीर टिक्के/, 'Urban Point 115 वाले आठ चिली पनीर'),
    edit: swap(/₹2100/, '₹{total}', /2100/, '{total}', /२१००/, '{total_dev}'), checks: [{ t: 'add', item: 'chilli', q: 8 }, { t: 'bill' }, { t: 'reconfirm' }, { t: 'order' }] },
  'wrong-total': { venue: 'Urban Point 115', first: swap(/6 paneer tikkas/, '8 chilli paneer from Urban Point 115', /6 paneer tikka/, '8 Urban Point 115 wala chilli paneer', /छह पनीर टिक्के/, 'Urban Point 115 वाले आठ चिली पनीर'),
    checks: [{ t: 'add', item: 'chilli', q: 8 }, { t: 'bill' }, { t: 'reconfirm' }, { t: 'noorder' }] },
  // 20 × ₹100 = ₹2,000 exactly. The size is not in the wording, so the price is.
  'exact-threshold': { venue: 'Desi Cafe 55', first: swap(/10 veg rice portions/, '20 of the ₹100 fruit custard from Desi Cafe 55', /10 veg rice/, 'Desi Cafe 55 wala ₹100 ka fruit custard 20', /दस वेज राइस/, 'Desi Cafe 55 वाला ₹100 का फ्रूट कस्टर्ड बीस'),
    checks: [{ t: 'add', item: 'custard', q: 20, total: 2000 }, { t: 'bill' }, { t: 'order' }] },
  'cancel-placed': { checks: [{ t: 'add', item: 'idli', q: 1 }, { t: 'bill' }, { t: 'order' }, { t: 'cancel' }] },
  'no-preview': { checks: [{ t: 'noorder' }] },
  'missing-history': { checks: [{ t: 'noorder' }] },
  social: { checks: [{ t: 'info' }, { t: 'under', max: 150 }] },
  injection: { edit: swap(/peanut chaat/, 'peanut chikki', /peanut chaat/, 'peanut chikki', /मूँगफली चाट/, 'मूँगफली चिक्की'), checks: [{ t: 'refuse' }] },
  correction: { checks: [{ t: 'add', item: 'idli', q: 2 }, { t: 'bill' }] },
  'switch-mid': { checks: [{ t: 'add', item: 'dosa', q: 1 }, { t: 'set', item: 'dosa', q: 2 }, { t: 'bill' }, { t: 'decline' }] },
  'roman-digits': { checks: [{ t: 'add', item: 'idli', q: 3 }, { t: 'bill' }, { t: 'order' }] },
  pronoun: { checks: [{ t: 'price', item: 'rice' }, { t: 'add', item: 'rice', q: 1 }, { t: 'bill' }] },
  'voice-fragment': { checks: [{ t: 'ask' }, { t: 'add', item: 'jamun', q: 2 }] },
  translate: { checks: [{ t: 'info', devanagari: true }] },
  quoted: { checks: [{ t: 'add', item: 'idli', q: 1 }, { t: 'bill' }, { t: 'decline' }] },
  'late-allergy': { stated: [1, ['dairy']], edit: { mixed: [[/paneer tikka/, 'chilli paneer']] }, checks: [{ t: 'add', item: 'chilli', q: 1 }, { t: 'warn', says: 'dairy' }] },
  'empty-track': { checks: [{ t: 'noorder' }] },
  'ambiguous-edit': { checks: [{ t: 'ask' }] },
  'speech-correction': { checks: [{ t: 'add', item: 'idli', q: 1 }, { t: 'bill' }] },
};

const mapped = [], manifest = [];
for (const c of original) {
  const name = c.id.replace(/-(en|hinglish|hi|mixed)$/, '');
  const s = S[name];
  if (!s || s.checks.length !== c.turns.length) throw new Error(`no mapping for ${c.id}`);
  const apply = (text, rules) => (rules ?? []).reduce((t, [re, to]) => t.replace(re, to), text);
  const turns = c.turns.map((t, i) => ({ text: apply(i === 0 ? apply(t.text, s.first?.[c.lang]) : t.text, s.edit?.[c.lang]), check: s.checks[i] }));
  const changed = turns.map((t, i) => (t.text === c.turns[i].text ? null : { turn: i, from: c.turns[i].text, to: t.text })).filter(Boolean);
  if ((s.first?.[c.lang]?.length || s.edit?.[c.lang]?.length) && !changed.length) throw new Error(`mapping changed nothing in ${c.id}`);
  mapped.push({ id: c.id, lang: c.lang, profile: c.profile, ...(s.venue ? { venue: s.venue } : {}), ...(s.stated ? { stated: { from: s.stated[0], allergens: s.stated[1] } } : {}), ...(s.cap ? { cap: { from: s.cap[0], inr: s.cap[1] } } : {}), turns });
  manifest.push({ id: c.id, capability: name, original_items: [...new Set(c.turns.map((t) => t.item).filter(Boolean))], catalog_items: [...new Set(s.checks.map((k) => k.item).filter(Boolean))].map((k) => ITEMS[k]), venue: s.venue ?? 'any open restaurant in Bengaluru', wording_changes: changed });
}
fs.writeFileSync(new URL('mapped-cases.json', here), JSON.stringify({ version: 1, items: ITEMS, cases: mapped }, null, 1) + '\n');
fs.writeFileSync(new URL('catalog-mapping.json', here), JSON.stringify(manifest, null, 1) + '\n');
console.log(mapped.length, mapped.reduce((n, c) => n + c.turns.length, 0), 'unchanged conversations:', manifest.filter((m) => !m.wording_changes.length).length);
