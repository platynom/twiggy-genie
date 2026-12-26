'use client';

/**
 * What: React wrapper around CartSyncController for the chat page.
 * Why: Polls only while the tab is visible, re-checks on focus and reconnect, and cleans up.
 * Called by: src/app/chat/page.tsx.
 */
import { useEffect, useRef } from 'react';
import { CartSyncController, type CartSnapshot, type FetchResult } from './cart-sync';

async function fetchCart(knownVersion: string | null): Promise<FetchResult> {
  const res = await fetch('/api/cart', {
    headers: knownVersion ? { 'If-None-Match': `"${knownVersion}"` } : {},
    cache: 'no-store',
  });
  if (res.status === 304) return { status: 'unchanged' };
  if (res.status === 401) return { status: 'unauthorized' };
  if (!res.ok) throw new Error(`cart ${res.status}`);
  const body = (await res.json()) as { cart_version: string };
  return { status: 'changed', snapshot: { version: body.cart_version, body } };
}

export function useCartSync(opts: {
  enabled: boolean;
  paused: boolean;
  onChange: (snapshot: CartSnapshot, origin: 'initial' | 'external') => void;
  onOnlineChange: (online: boolean) => void;
  onUnauthorized: () => void;
}) {
  const ref = useRef<CartSyncController | null>(null);
  const handlers = useRef(opts);
  useEffect(() => {
    handlers.current = opts;
  });

  useEffect(() => {
    if (!opts.enabled) return;
    const controller = new CartSyncController({
      fetchCart,
      onChange: (s, o) => handlers.current.onChange(s, o),
      onOnlineChange: (on) => handlers.current.onOnlineChange(on),
      onUnauthorized: () => handlers.current.onUnauthorized(),
    });
    ref.current = controller;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        controller.start();
        controller.pokeNow();
      } else {
        controller.stop(); // no polling in hidden tabs
      }
    };
    const onFocus = () => controller.pokeNow();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    if (document.visibilityState === 'visible') controller.start();
    return () => {
      controller.stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      ref.current = null;
    };
  }, [opts.enabled]);

  useEffect(() => {
    ref.current?.setPaused(opts.paused);
  }, [opts.paused]);

  return ref;
}
