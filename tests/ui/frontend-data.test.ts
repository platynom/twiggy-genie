// The redesigned UI shows catalog cuisines and the MCP tool list as static content; these tests keep
// that content tied to the real dataset and the real MCP server so it cannot drift or be invented.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_CUISINES } from '@/components/home/CuisineArt';
import { SERVED_CITIES } from '@/lib/cities';

const root = process.cwd();

describe('frontend content matches the backend', () => {
  it('home cuisines are exactly the cuisines in data/restaurants.json', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'data/restaurants.json'), 'utf8'));
    const rows: Array<{ cuisine: string }> = Array.isArray(raw) ? raw : raw.restaurants;
    expect([...new Set(rows.map((r) => r.cuisine))].sort()).toEqual([...CATALOG_CUISINES].sort());
  });

  it('sign-up and profile offer exactly the cities in data/restaurants.json', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'data/restaurants.json'), 'utf8'));
    const rows: Array<{ city: string }> = Array.isArray(raw) ? raw : raw.restaurants;
    expect([...new Set(rows.map((r) => r.city))].sort()).toEqual([...SERVED_CITIES].sort());
  });

  it('the Connect page lists exactly the eight tools registered by the MCP server', () => {
    const server = fs.readFileSync(path.join(root, 'src/mcp/server.ts'), 'utf8');
    const registered = [...server.matchAll(/registerTool\(\s*['"]([a-z_]+)['"]/g)].map((m) => m[1]);
    const page = fs.readFileSync(path.join(root, 'src/app/connect/page.tsx'), 'utf8');
    const listed = [...page.matchAll(/^\s*\['([a-z_]+)', '/gm)].map((m) => m[1]);
    expect(registered).toHaveLength(8);
    expect(listed.sort()).toEqual([...registered].sort());
  });
});
