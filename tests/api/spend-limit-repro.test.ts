/**
 * Reproduction of the reviewed defect (independent browser test, revision 44c7555):
 * a ₹400 limit stated in chat did not stop the cart's "One more" button (REST set-quantity),
 * and after a refresh (client state lost) a ₹686 preview was issued.
 * The agent itself is mocked: only the server's handling of the stated limit is under test.
 */
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { POST as mint } from '@/app/api/eval/token/route';
import { POST as chatRoute } from '@/app/api/chat/route';
import { POST as itemsRoute } from '@/app/api/cart/items/route';
import { GET as cartRoute } from '@/app/api/cart/route';
import { createDb, getDb, type DbHandle } from '@/db/client';
import { loadDataset } from '@/data/adapter';
import { seedDatabase } from '@/db/seed';
import { getAuthFromBearer } from '@/lib/auth';
import { previewOrder } from '@/domain/preview';
import { runAgentTurn } from '@/agent/loop';

vi.mock('@/db/client', { spy: true });
vi.mock('@/agent/loop', () => ({ runAgentTurn: vi.fn(async () => ({ state: {} })) }));
let handle: DbHandle;
beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  vi.mocked(getDb).mockResolvedValue(handle.db);
  await seedDatabase(handle.db, loadDataset('real'));
}, 120_000);
afterAll(async () => { await handle?.close(); });

const auth = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const setQty = (token: string, quantity: number) => itemsRoute(new NextRequest('http://localhost/api/cart/items', {
  method: 'POST', headers: auth(token), body: JSON.stringify({ dish_id: 'D0001', quantity, mode: 'set' }),
}));
async function chat(token: string, message: string, state: Record<string, unknown> = {}) {
  const res = await chatRoute(new NextRequest('http://localhost/api/chat', {
    method: 'POST', headers: auth(token), body: JSON.stringify({ message, history: [], state }),
  }));
  await res.text(); // drain the stream so the turn completes
}

it('a ₹400 limit stated in chat stops the cart plus button, survives a refresh, and blocks the preview', async () => {
  const { token } = await (await mint(new NextRequest('http://localhost/api/eval/token', { method: 'POST', body: '{"diet":"veg"}' }))).json();
  expect((await setQty(token, 1)).status).toBe(200); // ₹343

  await chat(token, 'make it two but keep the entire order under ₹400');

  // The "One more" button: same REST route, no cap in the body.
  const plus = await setQty(token, 2);
  expect(plus.status).toBe(422);
  expect((await plus.json()).error_code).toBe('BUDGET_EXCEEDED');
  const cart = await (await cartRoute(new NextRequest('http://localhost/api/cart', { headers: auth(token) }))).json();
  expect(cart.total_inr).toBe(343);

  // "Refresh": the browser forgets its state. The next turn must still carry the server's limit.
  await chat(token, 'preview my order', {});
  const lastState = vi.mocked(runAgentTurn).mock.calls.at(-1)![0].state;
  expect(lastState.spendCapInr).toBe(400);

  // Even with no cap argument at all (e.g. an MCP client that never passes max_total_inr).
  const a = await getAuthFromBearer(handle.db, token);
  const ctx = { db: handle.db, userId: a!.user.id, profile: a!.profile };
  await expect(previewOrder(ctx)).resolves.toMatchObject({ total_inr: 343 });
});
