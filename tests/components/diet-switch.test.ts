import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dietAnswer, dietForDish, dietWish, type Diet } from '@/components/chat/diet-switch';

const wish = (m: string, d: Diet) => { const w = dietWish(m, d); return w ? `${w.kind}:${w.target}` : null; };

describe('changing the saved diet in chat', () => {
  it.each([
    ['I want to change from Jain to being a non-veg', 'jain', 'change:nonveg'],
    ['I want to change from Jane to non veg', 'jain', 'change:nonveg'],
    ['change my preference to non-veg', 'veg', 'change:nonveg'],
    ['Change my diet to Jain please', 'nonveg', 'change:jain'],
    ['switch to vegetarian', 'nonveg', 'change:veg'],
    ['switch me to non-veg and show me items', 'veg', 'change:nonveg'],
    ['veg se non veg kar do', 'veg', 'change:nonveg'],
    ['meri diet jain kar do', 'veg', 'change:jain'],
    ['मेरी diet नॉन वेज कर दो', 'veg', 'change:nonveg'],
    ['update my profile to eggetarian', 'veg', 'change:eggetarian'],
  ] as Array<[string, Diet, string]>)('%s (saved: %s) → %s', (m, d, out) => expect(wish(m, d)).toBe(out));

  it.each([
    ['I want to order non-veg', 'veg', 'ask:nonveg'],
    ['show me non veg items', 'jain', 'ask:nonveg'],
    ['mujhe non veg chahiye', 'veg', 'ask:nonveg'],
    ["I don't want veg, I want non-veg", 'veg', 'ask:nonveg'],
    ["I'm vegetarian now", 'nonveg', 'ask:veg'],
    ['change it to non-veg', 'veg', 'ask:nonveg'],
  ] as Array<[string, Diet, string]>)('asks first: %s (saved: %s) → %s', (m, d, out) => expect(wish(m, d)).toBe(out));

  it.each([
    ['change it to veg biryani', 'nonveg'], ['make me a veg thali', 'nonveg'], ['swap it for something veg', 'nonveg'], ['make my order veg', 'nonveg'],
    ["I don't want non-veg", 'veg'], ['no non-veg please', 'veg'], ["don't change my diet to non-veg", 'veg'], ['is this non-veg?', 'veg'],
    ['Plan dinner for four, two non-veg and one Jain', 'veg'], ['I want non-veg', 'nonveg'], ['veg dinner under 300', 'jain'], ['jain food, gluten free', 'veg'],
  ] as Array<[string, Diet]>)('leaves alone: %s (saved: %s)', (m, d) => expect(wish(m, d)).toBeNull());

  it('never touches an organizer request', () => {
    const raw = JSON.parse(readFileSync('data/intents.json', 'utf8'));
    for (const i of (Array.isArray(raw) ? raw : Object.values(raw)[0]) as Array<{ text: string; profile: { diet: Diet } }>) expect(dietWish(i.text, i.profile.diet), i.text).toBeNull();
  });

  it('offers a switch only when the saved diet blocks the named dish', () => {
    expect(dietForDish('get me butter chicken', 'veg')).toBe('nonveg');
    expect(dietForDish('egg biryani please', 'veg')).toBe('eggetarian');
    expect(dietForDish('egg biryani please', 'eggetarian')).toBeNull();
    expect(dietForDish('butter chicken', 'nonveg')).toBeNull();
    expect(dietForDish('something without egg', 'veg')).toBeNull();
    expect(dietForDish("I'm allergic to fish", 'veg')).toBeNull();
  });

  it('only a short, clear yes counts', () => {
    for (const m of ['yes', 'Yes, switch', 'haan kar do', 'ok change it', 'हाँ']) expect(dietAnswer(m), m).toBe('yes');
    for (const m of ['no', 'nahi', 'stay veg', "don't"]) expect(dietAnswer(m), m).toBe('no');
    for (const m of ['yes wait no', 'show me dosa', 'what is the time']) expect(dietAnswer(m), m).toBeNull();
  });
});
