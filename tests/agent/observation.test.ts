import { describe, expect, it } from 'vitest';
import { extractTargetIds, summarizeObservation } from '../../src/agent/observation';

describe('summarizeObservation', () => {
  it('keeps a target dish that sits late in a long menu', () => {
    const dishes = Array.from({ length: 25 }, (_, i) => ({
      id: `D${String(i + 1).padStart(4, '0')}`,
      name: `Dish number ${i + 1} with a fairly long descriptive name`,
      price_inr: 200 + i,
      allowed_for_you: i !== 24,
      blocked_reasons: i === 24 ? ['allergen: tree_nut'] : [],
      spice_level: 2,
    }));
    const text = summarizeObservation('get_menu', { restaurant: { id: 'R001', name: 'Chaat Hub 1', is_open: true }, dishes }, ['D0025']);
    expect(text).toContain('D0025');
    expect(text).toContain('BLOCKED(allergen: tree_nut)');
    // The old 600-char cut lost everything after the first few dishes.
    expect(JSON.stringify({ dishes }).slice(0, 600)).not.toContain('D0025');
  });

  it('keeps error guidance verbatim', () => {
    const text = summarizeObservation('place_order', {
      error_code: 'HIGH_VALUE_ACK_REQUIRED', message: 'Order total ₹2401 exceeds ₹2000.', next_step: 'Ask the user to confirm ₹2401.',
    });
    expect(JSON.parse(text)).toEqual({
      error_code: 'HIGH_VALUE_ACK_REQUIRED', message: 'Order total ₹2401 exceeds ₹2000.', next_step: 'Ask the user to confirm ₹2401.',
    });
  });

  it('keeps ids, totals and ack flags from a preview', () => {
    const text = summarizeObservation('preview_order', {
      confirmation_id: 'abc', total_inr: 2401, items: [{ dish_id: 'D0001', dish_name: 'Dosa', quantity: 7, line_total_inr: 2401 }],
      safety_receipt: { within_profile_budget: false, requires_high_value_ack: true, warnings: ['High-value order'] },
    });
    expect(text).toContain('"confirmation_id":"abc"');
    expect(text).toContain('"requires_high_value_ack":true');
    expect(text).toContain('D0001 Dosa x7');
  });

  it('extracts target ids from a task prompt', () => {
    expect(extractTargetIds('Open R001 and add D0003 twice')).toEqual(['R001', 'D0003']);
  });
});
