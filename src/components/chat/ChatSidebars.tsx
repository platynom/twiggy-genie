'use client';

/**
 * What: The cart and order panel beside the chat: live cart with quantity controls, budget meter,
 *       attached plan rules, the opt-in untrusted restaurant text, and a simulated order timeline.
 * Why: Server state stays authoritative: quantity changes call the existing POST /api/cart/items
 *      (same guards as MCP add_to_cart) and the panel re-reads the cart afterwards. On narrow
 *      screens the same element collapses into a bar at the top of the chat.
 * Called by: src/app/chat/page.tsx.
 */

import { useState } from 'react';
import { Icon, type IconName } from '../ui/Icon';
import type { CartView, OrderSummaryView, UntrustedDescriptionView } from './types';

interface ChatSidebarsProps {
  cart: CartView | null;
  untrustedDesc: UntrustedDescriptionView | null;
  orders: OrderSummaryView[];
  onLoadUntrustedDescription: (restaurantId: string) => void;
  onWatchOrder: (orderId: string) => void;
  onCancelOrder: (orderId: string) => void;
  onSetQuantity?: (dishId: string, quantity: number) => Promise<void>;
  defaultBudget?: number | null;
  spendCap?: number | null;
  planNote?: string | null;
}

const STEPS: Array<{ status: string; label: string; icon: IconName }> = [
  { status: 'PLACED', label: 'Placed', icon: 'receipt' },
  { status: 'ACCEPTED', label: 'Accepted', icon: 'check' },
  { status: 'PREPARING', label: 'Preparing', icon: 'chef' },
  { status: 'OUT_FOR_DELIVERY', label: 'On the way', icon: 'bike' },
  { status: 'DELIVERED', label: 'Delivered', icon: 'home' },
];

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function BudgetMeter({ total, defaultBudget, spendCap }: { total: number; defaultBudget?: number | null; spendCap?: number | null }) {
  const limit = spendCap ?? defaultBudget ?? null;
  if (!limit) return null;
  const pct = Math.min(100, Math.round((total / limit) * 100));
  const over = total > limit;
  const isCap = spendCap != null;
  return (
    <div className="mt-3 rounded-xl bg-white/[0.03] p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-muted">{isCap ? 'Order cap (hard limit)' : 'Default budget (a guide)'}</span>
        <span className={over ? 'font-semibold text-warn' : 'text-muted'}>{inr(total)} of {inr(limit)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={total}
        aria-label={isCap ? 'Spending against your order cap' : 'Spending against your default budget'}>
        <div className={`h-full rounded-full transition-[width] duration-300 ${over ? 'bg-warn' : pct > 85 ? 'bg-brand-400' : 'bg-ok'}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 text-[11px] text-subtle">{over ? `${inr(total - limit)} over` : `${inr(limit - total)} remaining`}</p>
    </div>
  );
}

function Timeline({ o }: { o: OrderSummaryView }) {
  if (o.status === 'CANCELLED') return <p className="mt-2 flex items-center gap-1.5 text-xs text-bad"><Icon name="x" size={14} />Cancelled</p>;
  const idx = STEPS.findIndex((s) => s.status === o.status);
  return (
    <ol className="mt-3 grid grid-cols-5 gap-1" aria-label={`Order progress: ${STEPS[idx]?.label ?? o.status}`}>
      {STEPS.map((s, i) => {
        const done = i < idx || o.status === 'DELIVERED';
        const current = i === idx && o.status !== 'DELIVERED';
        return (
          <li key={s.status} className="flex flex-col items-center gap-1 text-center" aria-current={current ? 'step' : undefined}>
            <span className={`relative flex h-7 w-7 items-center justify-center rounded-full ring-1 transition ${
              done ? 'bg-ok/15 text-ok ring-ok/40' : current ? 'bg-brand-500/15 text-brand-300 ring-brand-400/60' : 'bg-ink-800 text-subtle ring-white/10'}`}>
              {current && <span className="absolute inset-0 animate-ping rounded-full bg-brand-400/20" />}
              <Icon name={done ? 'check' : s.icon} size={13} />
            </span>
            <span className={`text-[10px] leading-tight ${current ? 'font-semibold text-fg' : 'text-subtle'}`}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function ChatSidebars({
  cart, untrustedDesc, orders, onLoadUntrustedDescription, onWatchOrder, onCancelOrder,
  onSetQuantity, defaultBudget, spendCap, planNote,
}: ChatSidebarsProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const count = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const active = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));

  async function setQty(dishId: string, q: number) {
    if (!onSetQuantity) return;
    setBusy(dishId);
    try { await onSetQuantity(dishId, q); } finally { setBusy(null); }
  }

  return (
    <aside className="relative z-20 flex min-h-0 flex-col border-b border-white/[0.06] bg-ink-950/70 backdrop-blur lg:border-b-0 lg:border-l lg:bg-transparent lg:backdrop-blur-none" aria-label="Cart and orders">
      {/* Panel header: always visible. On small screens it toggles the panel body. */}
      <div className="flex items-center gap-3 px-4 py-2.5 lg:pt-5">
        <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-ink-800 text-brand-300 ring-1 ring-white/10">
          <Icon name="cart" size={18} />
          {count > 0 && <span key={count} className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-brand-500 px-1 text-center text-[11px] font-bold leading-5 text-[#1a0d00] animate-pop">{count}</span>}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-fg">Live Cart</h2>
          <p className="truncate text-xs text-subtle">{count ? `${cart?.restaurant_name} · ${inr(cart?.total_inr ?? 0)}` : 'Empty'}{active ? ` · order ${active.status.replace(/_/g, ' ').toLowerCase()}` : ''}</p>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="cart-body"
          className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted hover:bg-white/[0.05] hover:text-fg lg:hidden">
          {open ? 'Hide' : 'View'}<Icon name="chevron-down" size={14} className={`transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <div id="cart-body" className={`${open ? 'block' : 'hidden'} absolute inset-x-0 top-full max-h-[70dvh] overflow-y-auto border-b border-white/[0.08] bg-ink-950/98 px-4 pb-4 shadow-lift scroll-thin lg:static lg:block lg:max-h-none lg:flex-1 lg:border-0 lg:bg-transparent lg:shadow-none`}>
        <section className="surface p-4">
          {!cart || cart.items.length === 0 ? (
            <div className="flex flex-col items-center py-5 text-center">
              <svg viewBox="0 0 64 48" className="h-12 w-16 text-ink-600" aria-hidden="true"><path d="M8 38h48M14 37a18 18 0 0 1 36 0" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><circle cx="32" cy="17" r="2.5" fill="currentColor" /><path d="M48 8l1.2 2.8 2.8 1.2-2.8 1.2-1.2 2.8-1.2-2.8-2.8-1.2 2.8-1.2z" fill="#ffa347" /></svg>
              <p className="mt-2 text-sm font-semibold text-fg">Your cart is empty</p>
              <p className="mt-0.5 text-xs text-subtle">Ask Genie for a dish, or plan a meal.</p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-brand-300">{cart.restaurant_name}</p>
                {cart.restaurant_id && (
                  <button type="button" onClick={() => onLoadUntrustedDescription(cart.restaurant_id!)} className="flex-none text-[11px] text-subtle underline-offset-2 hover:text-brand-300 hover:underline">
                    About restaurant
                  </button>
                )}
              </div>
              <ul className="mt-3 space-y-2.5">
                {cart.items.map((item) => (
                  <li key={item.dish_id} className="flex items-center gap-3 animate-fade">
                    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-gradient-to-br from-ink-700 to-ink-800 text-brand-300 ring-1 ring-white/10" aria-hidden="true">
                      <Icon name="chef" size={18} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-fg">{item.dish_name}</p>
                      <p className="text-[11px] text-subtle">{inr(item.unit_price_inr)} each</p>
                    </div>
                    {onSetQuantity ? (
                      <div className={`flex items-center rounded-lg bg-ink-800 ring-1 ring-white/10 ${busy === item.dish_id ? 'opacity-60' : ''}`}>
                        <button type="button" disabled={busy !== null} onClick={() => void setQty(item.dish_id, item.quantity - 1)}
                          aria-label={item.quantity === 1 ? `Remove ${item.dish_name}` : `One fewer ${item.dish_name}`} className="flex h-8 w-8 items-center justify-center text-muted hover:text-fg disabled:opacity-50">
                          <Icon name={item.quantity === 1 ? 'trash' : 'minus'} size={14} />
                        </button>
                        <span className="w-5 text-center text-sm font-semibold tabular-nums" aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
                        <button type="button" disabled={busy !== null || item.quantity >= 50} onClick={() => void setQty(item.dish_id, item.quantity + 1)}
                          aria-label={`One more ${item.dish_name}`} className="flex h-8 w-8 items-center justify-center text-muted hover:text-fg disabled:opacity-50">
                          <Icon name="plus" size={14} />
                        </button>
                      </div>
                    ) : <span className="text-sm text-muted">{item.quantity}×</span>}
                    <span className="w-16 text-right text-sm font-medium tabular-nums text-fg">{inr(item.line_total_inr)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 space-y-1 border-t border-white/[0.06] pt-3 text-sm">
                <div className="flex justify-between text-muted"><span>Subtotal</span><span className="tabular-nums">{inr(cart.subtotal_inr)}</span></div>
                <div className="flex justify-between font-display text-base font-bold text-fg"><span>Total</span><span key={cart.total_inr} className="tabular-nums animate-pop">{inr(cart.total_inr)}</span></div>
                <p className="text-[11px] text-subtle">No delivery fee or taxes are added in this simulation.</p>
              </div>
              <BudgetMeter total={cart.total_inr} defaultBudget={defaultBudget} spendCap={spendCap} />
              {planNote && <p className="mt-3 flex gap-2 rounded-xl bg-brand-500/[0.07] p-2.5 text-[11px] leading-relaxed text-brand-200"><Icon name="leaf" size={14} className="mt-px" />{planNote}</p>}
            </>
          )}

          {untrustedDesc && (
            <div className="mt-3 rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[11px] leading-relaxed">
              <p className="flex items-center gap-1.5 font-semibold text-warn"><Icon name="shield" size={14} />Restaurant-provided info (untrusted): {untrustedDesc.restaurant}</p>
              <p className="mt-1 text-muted">{untrustedDesc.text}</p>
              {untrustedDesc.flags.length > 0 && <p className="mt-1 text-subtle">Sanitizer flags: {untrustedDesc.flags.join(', ')}</p>}
              <p className="mt-1 text-subtle">Shown to you only; never given to the assistant.</p>
            </div>
          )}
        </section>

        <section className="surface mt-3 p-4" aria-labelledby="orders-h">
          <h2 id="orders-h" className="flex items-center gap-2 text-sm font-bold text-fg"><Icon name="bike" size={16} className="text-brand-300" />Order Tracker</h2>
          {orders.length === 0 ? (
            <p className="mt-2 text-xs text-subtle">No orders yet. Orders and delivery are simulated.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {orders.slice(0, 5).map((o) => (
                <li key={o.order_id} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-semibold text-fg">{o.restaurant_name}</p>
                    <span className="text-sm font-semibold tabular-nums text-fg">{inr(o.total_inr)}</span>
                  </div>
                  <p className="text-[11px] text-subtle"><code>{o.order_id}</code>{!['DELIVERED', 'CANCELLED'].includes(o.status) ? ` · about ${o.minutes_remaining} min left` : ''}</p>
                  <Timeline o={o} />
                  <div className="mt-2.5 flex items-center justify-between text-[11px]">
                    <button type="button" onClick={() => onWatchOrder(o.order_id)} className="font-medium text-sky-300 hover:underline">
                      {o.status === 'DELIVERED' || o.status === 'CANCELLED' ? o.status : `Watch live (~${o.minutes_remaining}m)`}
                    </button>
                    {(o.status === 'PLACED' || o.status === 'ACCEPTED') && (
                      <button type="button" onClick={() => onCancelOrder(o.order_id)} className="font-medium text-bad hover:underline">Cancel</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[10px] text-subtle">Simulated delivery: status follows a timer, not a real courier.</p>
        </section>
      </div>
    </aside>
  );
}
