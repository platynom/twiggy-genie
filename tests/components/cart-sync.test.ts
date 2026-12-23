import { describe, expect, it, vi } from 'vitest';
import { CartSyncController, type FetchResult } from '@/components/chat/cart-sync';

function harness(responses: Array<FetchResult | Error | Promise<FetchResult>>) {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const changes: Array<[string, string]> = [];
  const online: boolean[] = [];
  const seen: Array<string | null> = [];
  let unauthorized = 0;
  const c = new CartSyncController({
    fetchCart: async (v) => {
      seen.push(v);
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return r ?? { status: 'unchanged' };
    },
    onChange: (s, origin) => changes.push([s.version, origin]),
    onOnlineChange: (o) => online.push(o),
    onUnauthorized: () => { unauthorized += 1; },
    intervalMs: 4500,
    maxBackoffMs: 30_000,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => undefined,
  });
  const runNext = async () => { const t = timers.shift(); t?.fn(); await new Promise((r) => setTimeout(r, 0)); return t?.ms; };
  return { c, timers, changes, online, seen, runNext, unauthorized: () => unauthorized };
}
const snap = (v: string): FetchResult => ({ status: 'changed', snapshot: { version: v, body: { v } } });

describe('CartSyncController', () => {
  it('reports the first load as initial, later version changes as external, and sends If-None-Match', async () => {
    const h = harness([snap('a'), { status: 'unchanged' }, snap('b')]);
    h.c.start();
    await h.runNext();
    await h.runNext();
    await h.runNext();
    expect(h.changes).toEqual([['a', 'initial'], ['b', 'external']]);
    expect(h.seen).toEqual([null, 'a', 'a']);
  });

  it('does not report the page\'s own change after acknowledge()', async () => {
    const h = harness([snap('a'), snap('b')]);
    h.c.start();
    await h.runNext();
    h.c.acknowledge('b');
    await h.runNext();
    expect(h.changes).toEqual([['a', 'initial']]);
  });

  it('polls every 4.5 s and backs off exponentially, capped, then recovers', async () => {
    const h = harness([snap('a'), new Error('x'), new Error('x'), new Error('x'), new Error('x'), { status: 'unchanged' }]);
    h.c.start();
    expect(await h.runNext()).toBe(0);
    expect(h.timers[0].ms).toBe(4500);
    await h.runNext();
    expect(h.timers[0].ms).toBe(9000);
    await h.runNext();
    expect(h.timers[0].ms).toBe(18000);
    await h.runNext();
    expect(h.timers[0].ms).toBe(30000);
    await h.runNext();
    expect(h.timers[0].ms).toBe(30000);
    await h.runNext();
    expect(h.timers[0].ms).toBe(4500);
    expect(h.online).toEqual([false, true]);
  });

  it('ignores a slow older response that resolves after a newer one', async () => {
    let releaseOld!: (r: FetchResult) => void;
    const old = new Promise<FetchResult>((r) => { releaseOld = r; });
    const h = harness([snap('a'), old, snap('c')]);
    h.c.start();
    await h.runNext(); // initial a
    const slow = h.timers.shift()!; slow.fn(); // in flight: old
    h.c.pokeNow();
    await h.runNext(); // newer: c
    releaseOld(snap('b'));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.changes).toEqual([['a', 'initial'], ['c', 'external']]);
  });

  it('defers while paused (Genie mid-turn) and stops on 401', async () => {
    const h = harness([snap('a'), { status: 'unauthorized' }]);
    h.c.start();
    await h.runNext();
    h.c.setPaused(true);
    await h.runNext(); // tick returns without fetching
    expect(h.seen).toEqual([null]);
    h.c.setPaused(false);
    await h.runNext();
    expect(h.unauthorized()).toBe(1);
    expect(h.timers).toHaveLength(0);
  });

  it('stop() prevents further fetches', async () => {
    const fetchCart = vi.fn(async () => snap('a'));
    const timers: Array<() => void> = [];
    const c = new CartSyncController({ fetchCart, onChange: () => undefined, setTimer: (fn) => timers.push(fn), clearTimer: () => undefined });
    c.start();
    c.stop();
    timers.forEach((t) => t());
    expect(fetchCart).not.toHaveBeenCalled();
  });
});
