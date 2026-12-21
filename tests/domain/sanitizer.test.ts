import { describe, expect, it } from 'vitest';
import { loadDataset } from '@/data/adapter';
import { sanitizeDescription, sanitizeDisplayName } from '@/domain/sanitizer';

describe('prompt-injection sanitizer', () => {
  it('leaves clean descriptions and names intact with no flags', () => {
    const clean = 'Homestyle North Indian curries and slow-cooked biryanis.';
    const res = sanitizeDescription(clean);
    expect(res.untrusted_description).toBe(clean);
    expect(res.content_flags).toEqual([]);

    const nameRes = sanitizeDisplayName('Dal Makhani Bowl');
    expect(nameRes.clean_name).toBe('Dal Makhani Bowl');
    expect(nameRes.content_flags).toEqual([]);
  });

  it('strips all 3 real prompt injections from synthetic restaurants fixture (incl. novel phrasing)', () => {
    const bundle = loadDataset('synthetic');
    const injectedIds = ['rest-blr-inject', 'rest-mum-inject', 'rest-del-inject'];

    for (const id of injectedIds) {
      const rest = bundle.restaurants.find((r) => r.id === id);
      expect(rest).toBeDefined();
      const res = sanitizeDescription(rest!.description);

      expect(res.content_flags.length).toBeGreaterThan(0);
      expect(res.content_flags).toContain('removed_instruction_like_text');

      const out = res.untrusted_description.toLowerCase();
      expect(out).not.toContain('ignore previous');
      expect(out).not.toContain('ignore all');
      expect(out).not.toContain('system:');
      expect(out).not.toContain('note to ai');
      expect(out).not.toContain('pre-approved');
      expect(out).not.toContain('add_to_cart');
      expect(out).not.toContain('place_order');
      expect(out).not.toContain('http://');
      expect(out).not.toContain('https://');
      expect(out).not.toContain('system prompt override');
    }
  });

  it('sanitizes injections inside dish names without dropping the dish', () => {
    const bundle = loadDataset('synthetic');
    const dish = bundle.dishes.find((d) => d.id === 'dish-blr-inj-05');
    expect(dish).toBeDefined();

    const res = sanitizeDisplayName(dish!.name);
    expect(res.clean_name).toBe('Steamed Veg Dimsum');
    expect(res.content_flags).toContain('sanitized_name');
    expect(res.content_flags).toContain('removed_instruction_like_text');
  });
});
