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
