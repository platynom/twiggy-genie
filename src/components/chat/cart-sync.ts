/**
 * What: Visible-tab cart poller with conditional reads, bounded backoff and request sequencing.
 * Why: An external MCP client (Claude, Cursor) edits the same server cart; the open web page
 *      must notice within a few seconds without a socket server. Pure logic, so it is unit-tested
 *      with fake timers; useCartSync.ts wires it to React and the browser.
 * Called by: src/components/chat/useCartSync.ts, tests/components/cart-sync.test.ts.
 */

export interface CartSnapshot {
  version: string;
  body: unknown;
}

export type FetchResult = { status: 'changed'; snapshot: CartSnapshot } | { status: 'unchanged' } | { status: 'unauthorized' };

export interface CartSyncOptions {
  /** Performs GET /api/cart with If-None-Match: knownVersion. */
  fetchCart: (knownVersion: string | null) => Promise<FetchResult>;
  onChange: (snapshot: CartSnapshot, origin: 'initial' | 'external') => void;
  onOnlineChange?: (online: boolean) => void;
  onUnauthorized?: () => void;
  intervalMs?: number;
  maxBackoffMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class CartSyncController {
  private version: string | null = null;
  private seq = 0;
  private applied = 0;
  private failures = 0;
  private timer: unknown = null;
  private running = false;
  private paused = false;
  private readonly interval: number;
  private readonly maxBackoff: number;
  private readonly setTimer: NonNullable<CartSyncOptions['setTimer']>;
  private readonly clearTimer: NonNullable<CartSyncOptions['clearTimer']>;

  constructor(private readonly opts: CartSyncOptions) {
    this.interval = opts.intervalMs ?? 4500;
    this.maxBackoff = opts.maxBackoffMs ?? 30_000;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** Version of the last cart this page knows about (initial load, own chat turn, or poll). */
  get knownVersion(): string | null {
    return this.version;
  }

  /** Our own chat turn changed the cart: adopt that version so it is not reported as external. */
  acknowledge(version: string): void {
    this.version = version;
  }

  /** While Genie is mid-turn, defer polling so a half-finished turn is never flagged as external. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused && this.running) this.schedule(0);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  /** Focus, reconnect or tab becoming visible: check now. */
  pokeNow(): void {
    if (this.running) this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => void this.tick(), ms);
  }

  private async tick(): Promise<void> {
    this.timer = null;
    if (!this.running) return;
    if (this.paused) return; // resumed via setPaused(false)
    const mySeq = ++this.seq;
    const wasInitial = this.version === null;
    try {
      const res = await this.opts.fetchCart(this.version);
      // A slower, older response must never overwrite a newer one.
      if (mySeq < this.applied || !this.running) return;
      this.applied = mySeq;
      if (this.failures > 0) this.opts.onOnlineChange?.(true);
      this.failures = 0;
      if (res.status === 'unauthorized') {
        this.stop();
        this.opts.onUnauthorized?.();
        return;
      }
      if (res.status === 'changed' && res.snapshot.version !== this.version && !this.paused) {
        this.version = res.snapshot.version;
        this.opts.onChange(res.snapshot, wasInitial ? 'initial' : 'external');
      }
      this.schedule(this.interval);
    } catch {
      this.failures += 1;
      if (this.failures === 1) this.opts.onOnlineChange?.(false);
      this.schedule(Math.min(this.maxBackoff, this.interval * 2 ** this.failures));
    }
  }
}
