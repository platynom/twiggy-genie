import { describe, expect, it } from 'vitest';
import { parseSpendCap } from '../../src/agent/spend-cap';

describe('parseSpendCap', () => {
  it.each([
    ['make it two but keep the entire order under 400 rupees', 400],
    ['order something spicy under ₹300 that arrives in 30 minutes', 300],
    ['anything below 250', 250],
    ['less than Rs. 500 please', 500],
    ['max ₹1,500', 1500],
    ['budget of 600', 600],
    ['keep it within 350', 350],
    ['not more than 450 rupees', 450],
    ['₹400 max', 400],
    ['400 rupees limit', 400],
    ['upto 700', 700],
    ['400 tak ka kuch bhi', 400],
    ['kuch spicy 300 se kam', 300],
    ['500 ke andar order karo', 500],
    ['800 se zyada nahi', 800],
  ])('%s -> ₹%d', (message, value) => {
    expect(parseSpendCap(message)).toEqual({ kind: 'set', maxTotalInr: value });
  });

  it.each([
    'deliver in under 30 minutes',
    'make it two',
    'within 5 km',
    'order for 4 people',
    'swap the paneer for something less spicy',
  ])('ignores non-money numbers and plain requests: %s', (message) => {
    expect(parseSpendCap(message)).toEqual({ kind: 'none' });
  });

  it.each(['no budget limit', 'any price is fine', 'remove the limit', 'limit hata do'])('clears on %s', (m) => {
    expect(parseSpendCap(m)).toEqual({ kind: 'clear' });
  });
});

describe('deadlines are never money (final review)', () => {
  for (const mins of [30, 100, 120, 240]) {
    it(`${mins} minutes alone`, () => {
      expect(parseSpendCap(`within ${mins} minutes`)).toEqual({ kind: 'none' });
      expect(parseSpendCap(`under ${mins} mins please`)).toEqual({ kind: 'none' });
      expect(parseSpendCap(`${mins} minute ke andar`)).toEqual({ kind: 'none' });
    });
    it(`${mins} minutes before and after money`, () => {
      expect(parseSpendCap(`under ${mins} minutes with a budget of ₹800`)).toEqual({ kind: 'set', maxTotalInr: 800 });
      expect(parseSpendCap(`budget ₹800, deliver within ${mins} minutes`)).toEqual({ kind: 'set', maxTotalInr: 800 });
      expect(parseSpendCap(`${mins} min mein, 1,500 tak`)).toEqual({ kind: 'set', maxTotalInr: 1500 });
    });
  }
  it.each([
    ['under ₹1,000 within 45 minutes', 1000],
    ['max ₹499.50', 499],
    ['₹2,00,000 limit', 200000],
    ['900 rupees max, 2 hours is fine', 900],
    ['feed 4 people under ₹1000 in 40 min', 1000],
    ['1000 ke andar, 30 min', 1000],
  ])('%s -> %d', (msg, cap) => expect(parseSpendCap(msg)).toEqual({ kind: 'set', maxTotalInr: cap }));
  it.each(['order D0001', 'track ord-123456', 'yes, confirm ₹2,000', 'make it 120', 'at 8 pm'])('no cap in %j', (msg) => {
    expect(parseSpendCap(msg)).toEqual({ kind: 'none' });
  });
  it('explicit clear still clears; a new deadline never does', () => {
    expect(parseSpendCap('no budget limit, within 30 minutes')).toEqual({ kind: 'clear' });
    expect(parseSpendCap('actually within 120 minutes')).toEqual({ kind: 'none' });
  });
});
