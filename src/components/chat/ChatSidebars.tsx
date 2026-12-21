'use client';

/**
 * What: Renders the Live Cart panel, opt-in untrusted restaurant info card, and Order Tracker.
 * Why: Keeps sidebar UI isolated from chat streaming and agent state management.
 * Called by: src/app/chat/page.tsx.
 */

import type { CartView, OrderSummaryView, UntrustedDescriptionView } from './types';

interface ChatSidebarsProps {
  cart: CartView | null;
  untrustedDesc: UntrustedDescriptionView | null;
  orders: OrderSummaryView[];
  onLoadUntrustedDescription: (restaurantId: string) => void;
  onWatchOrder: (orderId: string) => void;
  onCancelOrder: (orderId: string) => void;
}

export function ChatSidebars({
  cart,
  untrustedDesc,
  orders,
  onLoadUntrustedDescription,
  onWatchOrder,
  onCancelOrder,
}: ChatSidebarsProps) {
  return (
    <aside className="flex flex-col gap-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Live Cart</h2>
          {cart?.restaurant_id && (
            <button
              type="button"
              onClick={() => onLoadUntrustedDescription(cart.restaurant_id!)}
              className="text-[11px] text-slate-400 underline hover:text-amber-300"
            >
              About restaurant
            </button>
          )}
        </div>
        {!cart || cart.items.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">Your cart is empty.</p>
        ) : (
          <div className="mt-3 space-y-2 text-xs">
            <p className="font-medium text-amber-300">{cart.restaurant_name}</p>
            <ul className="space-y-1.5">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="flex justify-between gap-2">
                  <span>
                    {item.quantity}× {item.dish_name}
                  </span>
                  <span className="text-slate-300">₹{item.line_total_inr}</span>
                </li>
              ))}
            </ul>
            <div className="border-t border-slate-800 pt-2 text-slate-300">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>₹{cart.subtotal_inr}</span>
              </div>
              <div className="mt-1 flex justify-between text-sm font-bold text-white">
                <span>Total</span>
                <span>₹{cart.total_inr}</span>
              </div>
            </div>
          </div>
        )}

        {untrustedDesc && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5 text-[11px]">
            <p className="font-semibold text-amber-300">
              Restaurant-provided info (untrusted): {untrustedDesc.restaurant}
            </p>
            <p className="mt-1 text-slate-300">{untrustedDesc.text}</p>
            {untrustedDesc.flags.length > 0 && (
              <p className="mt-1 text-slate-500">
                Sanitizer flags: {untrustedDesc.flags.join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="text-sm font-semibold text-white">Order Tracker</h2>
        {orders.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No orders placed yet.</p>
        ) : (
          <ul className="mt-3 space-y-2.5 text-xs">
            {orders.slice(0, 5).map((o) => (
              <li
                key={o.order_id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <code className="text-[11px] text-slate-300">{o.order_id}</code>
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    {o.status}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">
                  {o.restaurant_name} · ₹{o.total_inr}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <button
                    type="button"
                    onClick={() => onWatchOrder(o.order_id)}
                    className="text-sky-300 hover:underline"
                  >
                    {o.status === 'DELIVERED' || o.status === 'CANCELLED'
                      ? o.status
                      : `Watch live (~${o.minutes_remaining}m)`}
                  </button>
                  {(o.status === 'PLACED' || o.status === 'ACCEPTED') && (
                    <button
                      type="button"
                      onClick={() => onCancelOrder(o.order_id)}
                      className="text-red-300 hover:underline"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
