// Writes scripts/browser/live-chat-driver.js with the organizer intents embedded (read-only copy).
import fs from 'node:fs';
const raw = JSON.parse(fs.readFileSync('data/intents.json', 'utf8'));
const list = Array.isArray(raw) ? raw : raw.intents;
const map = Object.fromEntries(list.map((x) => [String(x.id), { text: x.text, profile: x.profile, expect: x.expect }]));
const tpl = fs.readFileSync('scripts/browser/live-chat-driver.template.js', 'utf8');
fs.writeFileSync('scripts/browser/live-chat-driver.js', tpl.replace('__INTENTS__', JSON.stringify(map)));
console.log('wrote scripts/browser/live-chat-driver.js with', list.length, 'intents');
