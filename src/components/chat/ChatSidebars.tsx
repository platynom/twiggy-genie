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
import { DishPhoto } from './DishPhoto';
import type { BudgetSummary, CartView, OrderSummaryView, UntrustedDescriptionView } from './types';

interface ChatSidebarsProps {
  cart: CartView | null;
  untrustedDesc: UntrustedDescriptionView | null;
  orders: OrderSummaryView[];
  onLoadUntrustedDescription: (restaurantId: string) => void;
  onWatchOrder: (orderId: string) => void;
  onCancelOrder: (orderId: string) => void;
  /** Resolves to an error message when the server refused the change, otherwise null. */
  onSetQuantity?: (dishId: string, quantity: number) => Promise<string | null>;
  onRemoveLimit?: () => void;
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

/**
 * Shows the server's budget summary (GET /api/cart `budget`). The binding hard limit (order limit,
 * meal-plan or group budget) always wins over the profile's default budget, which is only a guide.
 * Nothing is recomputed here except presentation, so the meter and the server never disagree.
 */
export function BudgetMeter({ budget, onRemoveLimit }: { budget?: BudgetSummary | null; onRemoveLimit?: () => void }) {
  if (!budget || budget.kind === 'none' || budget.limit_inr === null) return null;
  const hard = budget.kind === 'hard';
  const over = budget.over_inr > 0;
  const name = budget.label ?? 'Budget';
  const status = over
    ? hard ? `${inr(budget.over_inr)} over the ${name.toLowerCase()}. Preview and checkout stay blocked until the cart is reduced.`
           : `${inr(budget.over_inr)} above your preferred budget. This is a guide, not a limit.`
    : `${inr(budget.remaining_inr)} remaining`;
  const others = budget.hard_limits.filter((l) => l.source !== budget.source);
  return (
    <div className={`mt-3 rounded-xl p-3 ${over && hard ? 'bg-bad/[0.07] ring-1 ring-bad/30' : 'bg-white/[0.03]'}`} data-testid="budget-meter">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-muted">
          {name}
          <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${hard ? 'bg-brand-500/15 text-brand-200' : 'bg-white/[0.06] text-subtle'}`}>{hard ? 'Hard limit' : 'Guide'}</span>
        </span>
        <span className={`tabular-nums ${over ? (hard ? 'font-semibold text-bad' : 'font-semibold text-warn') : 'text-muted'}`}>{inr(budget.total_inr)} of {inr(budget.limit_inr)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={budget.limit_inr} aria-valuenow={Math.min(budget.total_inr, budget.limit_inr)}
        aria-valuetext={`${inr(budget.total_inr)} of ${inr(budget.limit_inr)} ${name.toLowerCase()}${hard ? ' (hard limit)' : ' (guide)'}: ${status}`} aria-label={`Spending against your ${name.toLowerCase()}`}>
        <div className={`h-full rounded-full transition-[width] duration-300 ${over ? (hard ? 'bg-bad' : 'bg-warn') : budget.percent > 85 ? 'bg-brand-400' : 'bg-ok'}`} style={{ width: `${budget.percent}%` }} />
      </div>
      <p className={`mt-1.5 flex gap-1.5 text-[11px] ${over && hard ? 'text-red-200' : 'text-subtle'}`}>
        {over && <Icon name="alert" size={13} className="mt-px flex-none" />}<span>{status}</span>
      </p>
      {others.length > 0 && (
        <p className="mt-1 text-[11px] text-subtle">Also applies: {others.map((l) => `${l.label} ${inr(l.limit_inr)}`).join(' · ')}. The lowest one binds.</p>
      )}
      {budget.order_limit_inr !== null && onRemoveLimit && (
        <button type="button" onClick={onRemoveLimit} className="mt-1.5 text-[11px] font-medium text-brand-300 underline-offset-2 hover:underline">
          Remove the {inr(budget.order_limit_inr)} order limit
        </button>
      )}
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
  onSetQuantity, onRemoveLimit, planNote,
}: ChatSidebarsProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Restaurant text requested from the conversation appears in this panel, which starts collapsed
  // on small screens: open it, otherwise the tap seems to do nothing.
  const [shownDesc, setShownDesc] = useState(untrustedDesc);
  if (untrustedDesc !== shownDesc) {
    setShownDesc(untrustedDesc);
    if (untrustedDesc) setOpen(true);
  }
  const count = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const active = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));

  async function setQty(dishId: string, q: number) {
    if (!onSetQuantity) return;
    setBusy(dishId);
    try { setNotice(await onSetQuantity(dishId, q)); } finally { setBusy(null); }
  }

  return (
    <aside className="relative z-20 flex min-h-0 flex-col border-b border-white/[0.06] bg-marigold lg:min-h-full lg:border-b-0" aria-label="Cart and orders">
      {/* Panel header: always visible. On small screens it toggles the panel body. */}
      <div className="flex items-center gap-3 px-4 py-2.5 lg:pt-5">
        <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-ink-800 text-brand-300 ring-1 ring-white/10">
          <Icon name="cart" size={18} />
          {count > 0 && <span key={count} className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-brand-500 px-1 text-center text-[11px] font-bold leading-5 text-(--on-brand) animate-pop">{count}</span>}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="show text-2xl text-maroon">Live Cart</h2>
          <p className="truncate text-[13px] font-medium text-maroon">{count ? `${cart?.restaurant_name} · ${inr(cart?.total_inr ?? 0)}` : 'Empty'}{active ? ` · order ${active.status.replace(/_/g, ' ').toLowerCase()}` : ''}</p>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="cart-body"
          className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted hover:bg-white/[0.05] hover:text-fg lg:hidden">
          {open ? 'Hide' : 'View'}<Icon name="chevron-down" size={14} className={`transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <div id="cart-body" className={`${open ? 'block' : 'hidden'} absolute inset-x-0 top-full max-h-[70dvh] overflow-y-auto border-b border-white/[0.08] bg-marigold px-4 pb-4 shadow-lift scroll-thin lg:static lg:block lg:max-h-none lg:flex-1 lg:border-0 lg:bg-transparent lg:shadow-none`}>
        <section className="surface p-4">
          {!cart || cart.items.length === 0 ? (
            <div className="flex flex-col items-center py-5 text-center">
              <svg viewBox="0 0 96 72" className="steam h-24 w-32" aria-hidden="true">
                <g fill="none" stroke="#7a2bd0" strokeWidth="3.5" strokeLinecap="round"><path d="M34 28q-5-6 0-11t0-11" /><path d="M48 26q-5-6 0-11t0-11" style={{ animationDelay: '-.9s' }} /><path d="M62 28q-5-6 0-11t0-11" style={{ animationDelay: '-1.7s' }} /></g>
                <ellipse cx="48" cy="38" rx="32" ry="6" fill="#ff7a1f" /><path d="M14 37h68c0 18-13 28-34 28S14 55 14 37z" fill="#c4124f" /><path d="M22 45q3 9 11 13" stroke="#ff9dbb" strokeWidth="4" strokeLinecap="round" fill="none" /><path d="M30 68h36" stroke="#3a0a1e" strokeWidth="5" strokeLinecap="round" />
              </svg>
              <p className="mt-2 text-lg font-bold text-brand-300">Your cart is empty</p>
              <p className="mt-0.5 text-sm text-muted">Ask Genie for a dish, or plan a meal.</p>
              {cart?.budget && cart.budget.hard_limits.length > 0 && (
                <p className="mt-3 text-[11px] text-subtle" data-testid="empty-cart-limits">
                  Hard limit for this order: {cart.budget.hard_limits.map((l) => `${l.label} ${inr(l.limit_inr)}`).join(' · ')}
                  {cart.budget.order_limit_inr !== null && onRemoveLimit && (<> · <button type="button" onClick={onRemoveLimit} className="font-medium text-brand-300 hover:underline">Remove order limit</button></>)}
                </p>
              )}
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
                    <DishPhoto name={item.dish_name} className="h-14 w-14 flex-none rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold leading-tight text-fg">{item.dish_name}</p>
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
                    <span className="w-12 text-right text-sm font-medium tabular-nums text-fg">{inr(item.line_total_inr)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 space-y-1 border-t border-white/[0.06] pt-3 text-sm">
                <div className="flex justify-between text-muted"><span>Subtotal</span><span className="tabular-nums">{inr(cart.subtotal_inr)}</span></div>
                <div className="flex justify-between font-display text-base font-bold text-fg"><span>Total</span><span key={cart.total_inr} className="tabular-nums animate-pop">{inr(cart.total_inr)}</span></div>
                <p className="text-[11px] text-subtle">No delivery fee or taxes are added in this simulation.</p>
              </div>
              {notice && (
                <p role="alert" className="mt-3 flex gap-2 rounded-xl bg-bad/[0.08] p-2.5 text-[12px] leading-relaxed text-red-100 ring-1 ring-bad/30">
                  <Icon name="alert" size={14} className="mt-0.5 flex-none text-bad" /><span className="flex-1">{notice}</span>
                  <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="flex-none text-subtle hover:text-fg"><Icon name="x" size={14} /></button>
                </p>
              )}
              <BudgetMeter budget={cart.budget?.total_inr === cart.total_inr ? cart.budget : null} onRemoveLimit={onRemoveLimit} />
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
          <h2 id="orders-h" className="flex items-center gap-2 text-base font-bold text-ok"><Icon name="bike" size={18} />Order Tracker</h2>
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
                  {o.status === 'OUT_FOR_DELIVERY' && (
                    <div className="mt-3" aria-hidden="true"><Icon name="bike" size={34} className="rider mx-auto text-brand-300" /><div className="road h-[3px] w-full" /></div>
                  )}
                  <Timeline o={o} />
                  {!['DELIVERED', 'CANCELLED'].includes(o.status) && (
                    <div className="mt-2.5 flex items-center justify-between text-[11px]">
                      <button type="button" onClick={() => onWatchOrder(o.order_id)} className="font-medium text-sky-300 hover:underline">
                        Watch live (~{o.minutes_remaining}m)
                      </button>
                      {(o.status === 'PLACED' || o.status === 'ACCEPTED') && (
                        <button type="button" onClick={() => onCancelOrder(o.order_id)} className="font-medium text-bad hover:underline">Cancel</button>
                      )}
                    </div>
                  )}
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
