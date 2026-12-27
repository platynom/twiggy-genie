/** /mcp limits: per user with a valid token, per address without one (load run, 27 Dec). */
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { POST as mcp } from '@/app/mcp/route';
import { POST as evalToken } from '@/app/api/eval/token/route';
import { loadDataset } from '@/data/adapter';
import * as dbModule from '@/db/client';
import type { DbHandle } from '@/db/client';
import { seedDatabase } from '@/db/seed';
import { resetRateLimitsForTest } from '@/lib/rate-limit';
import { NextRequest } from 'next/server';

let h: DbHandle;
beforeAll(async () => {
  h = await dbModule.createDb({ databaseUrl: '', pgliteDataDir: 'memory://' });
  await seedDatabase(h.db, loadDataset('real'));
}, 120000);
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); resetRateLimitsForTest(); });
afterAll(async () => { await h?.close(); });

const ip = { 'x-forwarded-for': '203.0.113.7' }; // everyone behind one address, as Genie's own calls are
const list = (token?: string) => mcp(new Request('http://localhost/mcp', { method: 'POST',
  headers: { ...ip, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }));
const user = async () => (await (await evalToken(new NextRequest('http://localhost/api/eval/token', { method: 'POST', headers: ip, body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune' }) }))).json()).token as string;

it('one busy user does not use up the allowance of others at the same address', async () => {
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(h.db);
  vi.stubEnv('RATE_LIMIT_MCP_PER_MIN', '3');
  const [a, b] = [await user(), await user()];
  expect([(await list(a)).status, (await list(a)).status, (await list(a)).status, (await list(a)).status]).toEqual([200, 200, 200, 429]);
  expect((await list(b)).status).toBe(200);
});

it('requests without a valid token are still limited per address, with 401 before 429', async () => {
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(h.db);
  vi.stubEnv('RATE_LIMIT_MCP_PER_MIN', '2');
  expect([(await list()).status, (await list('guessed')).status, (await list('guessed-again')).status]).toEqual([401, 401, 429]);
});
