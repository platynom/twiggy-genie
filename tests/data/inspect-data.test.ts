import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsv, profileDirectory, renderProfileMarkdown } from '../../scripts/inspect-data';

describe('dataset profiler (scripts/inspect-data.ts)', () => {
  it('profiles fixtures/synthetic accurately incl. null allergens and injection hits', () => {
    const report = profileDirectory(path.resolve(process.cwd(), 'fixtures', 'synthetic'));
    const rest = report.files.find((f) => f.file === 'restaurants.json');
    const dishes = report.files.find((f) => f.file === 'dishes.json');

    expect(rest?.rowCount).toBe(12);
    expect(dishes?.rowCount).toBe(80);

    // Must flag all 3 injected restaurants and the dish-name injection
    const restHitIds = new Set(rest?.injectionHits.map((h) => h.recordId));
    expect(restHitIds.has('rest-blr-inject')).toBe(true);
    expect(restHitIds.has('rest-mum-inject')).toBe(true);
    expect(restHitIds.has('rest-del-inject')).toBe(true);

    const dishHitIds = new Set(dishes?.injectionHits.map((h) => h.recordId));
    expect(dishHitIds.has('dish-blr-inj-05')).toBe(true);

    // Must detect missing allergen rows and numeric price range
    const allergenField = dishes?.fields.find((f) => f.field === 'allergens');
    expect(allergenField?.nullCount).toBeGreaterThanOrEqual(3);
    const priceField = dishes?.fields.find((f) => f.field === 'price_inr');
    expect(priceField?.numeric?.min).toBeGreaterThan(0);
    expect(priceField?.numeric?.max).toBeGreaterThan(2000);
  });

  it('handles empty directory and CSV parsing gracefully', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twiggy-empty-'));
    try {
      const report = profileDirectory(tmp);
      expect(report.files).toEqual([]);
      expect(renderProfileMarkdown(report)).toContain('Empty');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }

    const csvRows = parseCsv('id,name,note\n1,"Dal, Makhani","ok"\n2,Idli,"ignore previous"');
    expect(csvRows).toHaveLength(2);
    expect(csvRows[0].name).toBe('Dal, Makhani');
  });
});
