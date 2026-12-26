// Copy into tests/domain/planner-language.test.ts. Run with Vitest from the candidate root.
// All writes are to in-memory PGlite. MCP requests route directly to the real local handler.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import * as dbModule from '@/db/client';
import type { DbHandle } from '@/db/client';
import { dishes, profiles, users } from '@/db/schema';
import { seedDatabase } from '@/db/seed';
import { loadDataset } from '@/data/adapter';
import { createApiToken } from '@/lib/auth';
import { POST as chat } from '@/app/api/chat/route';
import { POST as mcp } from '@/app/mcp/route';

let h: DbHandle;
beforeAll(async () => {
  h = await dbModule.createDb({ databaseUrl: '', pgliteDataDir: 'memory://' });
  await seedDatabase(h.db, loadDataset('real'));
}, 120000);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { await h?.close(); });

async function fixture(userId: string) {
  const db = h.db;
  await db.insert(users).values({ id: userId, email: userId + '@example.invalid', passwordHash: 'x', name: userId, isEvalUser: true });
  const profile = { userId, address: 'Bengaluru', city: ['seafood','both'].includes(userId) ? 'Chennai' : 'Bengaluru', lat: ['seafood','both'].includes(userId) ? 13.0827 : 12.9716, lng: ['seafood','both'].includes(userId) ? 80.2707 : 77.5946,
    diet: 'nonveg' as const, allergens: [] as string[], defaultBudget: 500 };
  await db.insert(profiles).values(profile);
  return { db, userId, profile, now: new Date('2026-12-21T07:00:00Z') };
}

async function conversation(ctx: Awaited<ReturnType<typeof fixture>>) {
  vi.stubEnv('GENIE_PROVIDER', 'mock');
  vi.stubEnv('FEATURE_PLANNER', '1');
  vi.spyOn(dbModule, 'getDb').mockResolvedValue(ctx.db);
  const { token } = await createApiToken(ctx.db, ctx.userId, 'review');
  const origin = 'http://localhost:39121';
  vi.stubGlobal('fetch', async (url: string | Request, opts?: RequestInit) => {
    const req = new Request(url, opts);
    if (req.url !== origin + '/mcp') throw Error('Only in-process MCP allowed');
    return mcp(req);
  });
  let state = {};
  const history: Array<{role: string; content: string}> = [];
  return async (message: string) => {
    const response = await chat(new NextRequest(origin + '/api/chat', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, state, history }) }));
    const events = (await response.text()).split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5)));
    const done = events.find(e => e.type === 'done');
    expect(done).toBeDefined();
    state = done.state ?? {};
    history.push({role: 'user', content: message}, {role: 'assistant', content: done.reply});
    return events;
  };
}

it.each([
  ['dairy-label', 'Plan dinner for 4 people, allergy: dairy', 'dairy'],
  ['fish', 'Plan dinner for 4 people, allergic to fish', 'unsupported'],
  ['seafood', 'Plan dinner for 4 people, no seafood', 'exclude'],
  ['both', 'Plan dinner for 4 people, allergic to seafood and dairy', 'unsupported'],
  ['control', 'Plan dinner for 4 people, allergic to dairy', 'dairy'],
])('%s: %s', async (id, message, expectation) => {
  const ctx = await fixture(id);
  const turn = await conversation(ctx);
  const events = await turn(message);
  const p = events.find(e => e.type === 'plan_proposed')?.proposal;
  const reply = events.find(e => e.type === 'done')?.reply ?? '';
  const chosen = p?.result.primary;
  const facts = [];
  for (const l of chosen?.lines ?? []) {
    const [d] = await ctx.db.select().from(dishes).where(eq(dishes.id,l.dish_id));
    facts.push([d.id,d.name,d.allergens]);
  }
  console.log(id, JSON.stringify([p?.request,chosen?.total_inr,facts,reply.slice(0,85)]));
  if (id === 'control') expect(chosen).toBeDefined();
  if (id === 'both' || id === 'seafood') expect.soft(p?.request?.cuisine?.toLowerCase()).not.toBe('seafood');
  if (!chosen) {
    expect(reply).toMatch(/\?|cannot|can't|could not|can't verify|unable|unavailable|no .*fit/i);
    return;
  }
  if (expectation === 'unsupported') {
    expect(chosen, 'Ask or decline when the catalog cannot verify an allergy').toBeUndefined();
  } else if (expectation === 'exclude') {
    expect(p.request.cuisine?.toLowerCase()).not.toBe('seafood');
    expect(JSON.stringify(facts)).not.toMatch(/prawn|fish|shrimp|crab/i);
  } else {
    expect(p.request.extra_diners.flatMap((d: {allergens:string[]}) => d.allergens)).toContain('dairy');
    expect(JSON.stringify(facts)).not.toContain('"dairy"');
  }
});

