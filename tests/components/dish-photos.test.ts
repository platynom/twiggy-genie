import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DISH_PHOTOS, photoFor, pricedDishes } from '@/components/chat/dish-photos';

const dishes = JSON.parse(readFileSync('data/dishes.json', 'utf8')) as Array<{ name: string; veg_type: string }>;

describe('dish photos', () => {
  it('covers every dish in the catalog with a local file, a licence and an author', () => {
    for (const d of dishes) expect(photoFor(d.name), d.name).toBeDefined();
    for (const p of DISH_PHOTOS) {
      expect(existsSync(`public/dishes/${p.slug}.webp`), p.slug).toBe(true);
      expect(p.license).toMatch(/^CC(0| BY(-SA)? [234]\.0)$/);
      expect(p.author).not.toBe('');
    }
  });
  it('labels each photo with the catalog diet type, so the moving menu never shows meat to a vegetarian', () => {
    for (const d of dishes) expect(photoFor(d.name)!.type, d.name).toBe(d.veg_type);
  });
  it('shows photos for dishes named with their own price, once each', () => {
    expect(pricedDishes('Here is your order preview from **Royal Darbar 61**:\n- 1× Pav Bhaji (Large) (₹114)\nSubtotal: ₹114').map((d) => [d.name, d.price])).toEqual([['Pav Bhaji (Large)', 114]]);
    expect(pricedDishes('**Masala Dosa** (₹120), **Idli Sambar** for ₹1,090. Masala Dosa is ₹120.').map((d) => [d.name, d.price])).toEqual([['Masala Dosa', 120], ['Idli Sambar', 1090]]);
  });
  it('shows nothing for a dish that was not found or has no price of its own', () => {
    expect(pricedDishes("I couldn't find Paneer Biryani in Pune.")).toEqual([]);
    expect(pricedDishes('No Paneer Biryani here, but Lemon Rice is ₹150.').map((d) => d.name)).toEqual(['Lemon Rice']);
  });
});
