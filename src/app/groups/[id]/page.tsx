'use client';

/**
 * What: Group order page for the host and guests: members, requests, conflicts, readiness, and the
 *       host's invite / approve / import / reopen / abandon controls.
 * Why: One shared draft; pending requests are proposals only. The host's cart changes only via the
 *      explicit "Apply to my cart" web action, and checkout stays in Genie (preview + separate yes).
 *      Polls with If-None-Match every 4.5 s while visible (same controller as the chat cart).
 * Called by: invite join flow and the planner's "Start a group".
 */
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { NavBar } from '@/components/NavBar';
import { CartSyncController } from '@/components/chat/cart-sync';
import type { GroupView } from '@/domain/groups';

type Cart = { restaurant_name: string | null; items: Array<{ dish_id: string; dish_name: string; quantity: number; line_total_inr: number }>; total_inr: number; cart_version: string };

export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [view, setView] = useState<GroupView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [extrasDiet, setExtrasDiet] = useState<string | null>(null);
  const [extrasAllergens, setExtrasAllergens] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [acceptPortions, setAcceptPortions] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  type Suggestion = { ok: boolean; primary: { restaurant_id: string; restaurant_name: string; total_inr: number; eta_minutes: number; lines: Array<{ dish_id: string; name: string; quantity: number; line_total_inr: number }> } | null; infeasible: { message: string } | null };
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const sync = useRef<CartSyncController | null>(null);
  const ownChanges = useRef(0); // polls that just reflect our own action are not "updated by someone else"

  useEffect(() => {
    const controller = new CartSyncController({
      fetchCart: async (known) => {
        const res = await fetch(`/api/groups/${id}`, { headers: known ? { 'If-None-Match': `"${known}"` } : {}, cache: 'no-store' });
        if (res.status === 304) return { status: 'unchanged' };
        if (res.status === 401) return { status: 'unauthorized' };
        if (res.status === 404) { setGone(true); return { status: 'unchanged' }; }
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as GroupView & { view_version: string };
        return { status: 'changed', snapshot: { version: body.view_version, body } };
      },
      onChange: (snap, origin) => {
        setView(snap.body as GroupView);
        setUpdatedAt(new Date().toLocaleTimeString());
        if (origin === 'external') {
          if (ownChanges.current > 0) ownChanges.current -= 1;
          else setNotice('The group was updated by someone else.');
        }
      },
      onUnauthorized: () => router.push(`/login?next=/groups/${id}`),
    });
    sync.current = controller;
    const vis = () => (document.visibilityState === 'visible' ? (controller.start(), controller.pokeNow()) : controller.stop());
    const focus = () => controller.pokeNow();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('focus', focus);
    window.addEventListener('online', focus);
    if (document.visibilityState === 'visible') controller.start();
    return () => {
      controller.stop();
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', focus);
    };
  }, [id, router]);

  async function act(body: Record<string, unknown>, url = `/api/groups/${id}/actions`): Promise<unknown> {
    if (!view) return null;
    setBusy(true); setError(null); setNotice(null);
    ownChanges.current = 2;
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected_revision: view.revision, ...body }) });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { message?: string; next_step?: string; group?: GroupView };
      if (res.status === 409 && data.group) {
        setView(data.group); setReviewing(false); setAcceptPortions(false);
        // A price or rule change after approval: say exactly what changed (the cart was not touched).
        setError(data.error_code === 'GROUP_REVIEW_REQUIRED' ? [data.message, data.next_step].filter(Boolean).join(' ') : 'The group changed — review the latest plan, then try again.');
        return null;
      }
      if (!res.ok) { setError([data.message, data.next_step].filter(Boolean).join(' ')); return null; }
      if ('id' in data && 'revision' in data) setView(data as unknown as GroupView);
      else if (data.view && typeof data.view === 'object') setView(data.view as GroupView);
      sync.current?.pokeNow();
      return data;
    } finally { setBusy(false); }
  }

  async function loadCart() {
    const res = await fetch('/api/cart', { cache: 'no-store' });
    if (res.ok) setCart((await res.json()) as Cart);
  }

  if (gone) {
    return (<div className="min-h-screen bg-slate-950 text-slate-100"><NavBar /><main className="mx-auto max-w-2xl px-4 py-8 text-sm"><p>This group isn&apos;t available to you.</p><Link href="/chat" className="text-amber-300">Back to chat</Link></main></div>);
  }
  if (!view) return (<div className="min-h-screen bg-slate-950 text-slate-100"><NavBar /><main className="mx-auto max-w-2xl px-4 py-8 text-sm text-slate-400">Loading group…</main></div>);

  const open = view.status === 'open' && !view.expired;
  const myRequests = new Map(view.contributions.filter((c) => c.is_yours).map((c) => [c.dish_id, c.quantity]));
  const statusLabel: Record<string, string> = { open: 'Collecting requests', frozen: 'Approved, ready to import', applied: 'In the host\'s cart', ordered: 'Order placed', abandoned: 'Abandoned' };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto grid max-w-6xl gap-4 px-4 py-4 text-sm lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2">
          <header className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-base font-semibold text-white">Group order · {view.restaurant?.name ?? 'no restaurant'} · {view.city}</h1>
              <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-xs text-amber-200">{view.expired ? 'Expired' : statusLabel[view.status] ?? view.status} · v{view.revision}</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {view.joined_count} joined of {view.planned_portions} planned
              {view.reserved_portions ? ` · ${view.reserved_portions} reserved portion${view.reserved_portions === 1 ? '' : 's'} not joined yet` : ''}
              {view.reserved_rules.count
                ? ` · host-stated rules for people not joined apply${view.reserved_rules.labels ? `: ${view.reserved_rules.labels.join('; ')}` : ''}`
                : view.reserved_portions ? ' (no restrictions stated for them; the host confirms those)' : ''}
              {' '}· Updated {updatedAt}
            </p>
            <p className="mt-1 text-xs text-slate-400">One restaurant; every dish must suit every joined diner. Requests are proposals until the host imports an approved version.</p>
            <div role="status" aria-live="polite" className="mt-1 text-xs text-sky-200">{notice}</div>
            {error && <p role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
          </header>

          {view.order && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-emerald-100">
              <p className="font-semibold">Order placed.</p>
              {view.is_host && view.order.order_id && <p className="text-xs">Order {view.order.order_id}: track or cancel it from <Link href="/chat" className="underline">your orders</Link>.</p>}
            </div>
          )}

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="font-semibold text-white">Combined meal</h2>
            {view.lines.length === 0 ? <p className="mt-1 text-slate-400">No requests yet.</p> : (
              <table className="mt-2 w-full text-left text-xs">
                <thead className="text-slate-400"><tr><th className="py-1">Dish</th><th>Qty</th><th>From</th><th className="text-right">Line</th></tr></thead>
                <tbody>{view.lines.map((l) => (
                  <tr key={l.dish_id} className="border-t border-slate-800"><td className="py-1">{l.name} <span className="text-slate-500">{l.dish_id}</span></td><td>{l.quantity}</td>
                    <td className="text-slate-400">{l.from.map((f) => `${f.alias} ×${f.quantity}`).join(', ')}</td><td className="text-right">₹{l.line_total_inr}</td></tr>
                ))}</tbody>
              </table>
            )}
            <p className="mt-2 font-semibold">Total ₹{view.total_inr}{view.cap_inr !== null ? ` of ₹${view.cap_inr} · ${view.remaining_inr! >= 0 ? `₹${view.remaining_inr} left` : `₹${-view.remaining_inr!} over`}` : ''} · {view.portions_requested} portions requested</p>
            {view.conflicts.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-red-200" aria-label="Conflicts">{view.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="font-semibold text-white">Requests</h2>
            <ul className="mt-1 divide-y divide-slate-800 text-xs" aria-label="Requests">
              {view.contributions.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span className={c.status === 'declined' ? 'text-slate-500 line-through' : ''}>
                    <span className="font-semibold">{c.alias}</span>: {c.quantity}× {c.dish_name} (₹{c.unit_price_inr})
                    {c.status === 'declined' && <span className="ml-1 no-underline">declined by host</span>}
                    {c.conflicts.length > 0 && <span className="ml-1 text-red-300">· {c.conflicts.join('; ')}</span>}
                  </span>
                  <span className="flex gap-1">
                    {c.is_yours && open && <button type="button" disabled={busy} onClick={() => void act({ action: 'contribute', dish_id: c.dish_id, quantity: 0 })} className="rounded border border-slate-700 px-1.5 py-0.5 hover:border-red-400">Remove</button>}
                    {view.is_host && !c.is_yours && open && (
                      <button type="button" disabled={busy} onClick={() => void act({ action: c.status === 'declined' ? 'restore' : 'decline', contribution_id: c.id })} className="rounded border border-slate-700 px-1.5 py-0.5 hover:border-amber-400">
                        {c.status === 'declined' ? 'Restore' : 'Decline'}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {open && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="font-semibold text-white">Request dishes</h2>
              <ul className="mt-1 max-h-80 divide-y divide-slate-800 overflow-y-auto text-xs" aria-label="Menu">
                {view.menu.filter((d) => d.is_available).map((d) => (
                  <li key={d.dish_id} className="flex items-center justify-between gap-2 py-1">
                    <span>{d.name} <span className="text-slate-500">{d.dish_id} · ₹{d.price_inr} · {d.veg_type}{d.allergens?.length ? ` · ${d.allergens.join(', ')}` : ''}</span>
                      {d.suits_everyone ? <span className="ml-1 text-emerald-300">suits everyone</span> : <span className="ml-1 text-red-300">not for everyone</span>}</span>
                    <span className="flex items-center gap-1">
                      <input aria-label={`Quantity of ${d.name}`} type="number" min={0} max={50} value={qty[d.dish_id] ?? myRequests.get(d.dish_id) ?? 0}
                        onChange={(e) => setQty({ ...qty, [d.dish_id]: Number(e.target.value) })} className="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5" />
                      <button type="button" disabled={busy} onClick={() => void act({ action: 'contribute', dish_id: d.dish_id, quantity: qty[d.dish_id] ?? myRequests.get(d.dish_id) ?? 1 })} className="rounded border border-slate-700 px-1.5 py-0.5 hover:border-amber-400">Request</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <aside className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
            <h2 className="text-sm font-semibold text-white">People</h2>
            <ul className="mt-1 space-y-1">
              {view.members.map((m) => (
                <li key={`${m.alias}-${m.role}`} className="flex justify-between">
                  <span>{m.alias}{m.is_you ? ' (you)' : ''} <span className="text-slate-500">{m.role}{m.has_restrictions ? ' · has restrictions' : ''}</span></span>
                  <span className={m.ready ? 'text-emerald-300' : 'text-slate-500'}>{m.role === 'host' ? 'host' : m.ready ? 'ready' : 'not ready'}</span>
                </li>
              ))}
            </ul>
            {!view.is_host && open && (
              <button type="button" disabled={busy} onClick={() => void act({ action: 'ready', ready: !view.you.ready })} className="mt-2 w-full rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-60">
                {view.you.ready ? `Ready for v${view.revision} ✓ (undo)` : `I'm happy with v${view.revision}`}
              </button>
            )}
            {!view.is_host && <p className="mt-1 text-slate-500">Marking ready approves this version of the plan. It is not an order and never places one.</p>}
          </div>

          {open && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h2 className="text-sm font-semibold text-white">My restrictions for this meal</h2>
              <p className="text-slate-400">Your saved profile always applies. You can only make it stricter here.</p>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <select aria-label="Stricter diet for this meal" value={extrasDiet ?? view.you.extra_diet ?? ''} onChange={(e) => setExtrasDiet(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-1 py-1">
                  <option value="">As my profile</option><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option>
                </select>
                <input aria-label="Also avoid" value={extrasAllergens ?? view.you.extra_allergens.join(', ')} onChange={(e) => setExtrasAllergens(e.target.value)} placeholder="also avoid…" className="rounded border border-slate-700 bg-slate-950 px-1 py-1" />
              </div>
              <button type="button" disabled={busy} onClick={() => void act({ action: 'set_extras', extra_diet: (extrasDiet ?? view.you.extra_diet) || null,
                extra_allergens: (extrasAllergens ?? view.you.extra_allergens.join(',')).split(/[,;]/).map((s) => s.trim()).filter(Boolean) }).then(() => { setExtrasDiet(null); setExtrasAllergens(null); })}
                className="mt-1 rounded border border-slate-700 px-2 py-1 hover:border-amber-400">Save restrictions</button>
              {!view.is_host && <button type="button" disabled={busy} onClick={() => void act({ action: 'leave' }).then((r) => r && router.push('/chat'))} className="ml-2 text-slate-400 hover:text-red-300">Leave group</button>}
            </div>
          )}

          {view.is_host && view.status !== 'ordered' && view.status !== 'abandoned' && (
            <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-950/10 p-4 text-xs">
              <h2 className="text-sm font-semibold text-white">Host controls</h2>
              {open && (
                <div>
                  <button type="button" disabled={busy} onClick={async () => {
                    const r = (await act({}, `/api/groups/${id}/invites`)) as { url?: string } | null;
                    if (r?.url) { setInviteUrl(r.url); setCopied(false); }
                  }} className="rounded border border-amber-400 px-2 py-1 text-amber-200">Create invite link</button>
                  <button type="button" disabled={busy} onClick={async () => { await fetch(`/api/groups/${id}/invites`, { method: 'DELETE' }); setInviteUrl(null); setNotice('All invite links were revoked. Members stay in the group.'); }} className="ml-2 text-slate-400 hover:text-red-300">Revoke links</button>
                  {inviteUrl && (
                    <div className="mt-1 flex gap-1">
                      <input readOnly aria-label="Invite link" value={inviteUrl} className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1 py-1" />
                      <button type="button" onClick={() => { void navigator.clipboard?.writeText(inviteUrl).then(() => setCopied(true)).catch(() => setCopied(false)); }} className="rounded bg-amber-500 px-2 font-semibold text-slate-950">{copied ? 'Copied' : 'Copy'}</button>
                    </div>
                  )}
                  <p className="mt-1 text-slate-500">Links expire in 24 hours. Opening one doesn&apos;t join anyone: guests sign in and choose to join.</p>
                </div>
              )}
              {open && (
                <div>
                  <button type="button" disabled={busy} onClick={async () => {
                    setSuggestion(null);
                    const res = await fetch(`/api/groups/${id}/suggest`, { cache: 'no-store' });
                    const b = (await res.json()) as Suggestion & { message?: string };
                    if (!res.ok) setError(b.message ?? 'Could not plan.'); else setSuggestion(b);
                  }} className="rounded border border-sky-400 px-2 py-1 text-sky-200">Suggest a plan that suits everyone</button>
                  {suggestion && (
                    <div className="mt-1 rounded border border-slate-700 p-2" aria-label="Suggested plan">
                      {suggestion.primary ? (
                        <>
                          <p className="font-semibold text-slate-200">{suggestion.primary.restaurant_name}: ₹{suggestion.primary.total_inr} · ETA ~{suggestion.primary.eta_minutes} min</p>
                          <ul>{suggestion.primary.lines.map((l) => <li key={l.dish_id}>{l.quantity}× {l.name} <span className="text-slate-500">{l.dish_id}</span> (₹{l.line_total_inr})</li>)}</ul>
                          {suggestion.primary.restaurant_id !== view.restaurant?.id && <p className="text-amber-200">This switches the restaurant from {view.restaurant?.name}. Guests&apos; requests there will show as conflicts until removed.</p>}
                          <button type="button" disabled={busy} onClick={() => {
                            const p = suggestion.primary!;
                            if (p.restaurant_id !== view.restaurant?.id && !window.confirm(`Switch the group to ${p.restaurant_name}?`)) return;
                            void act({ action: 'adopt_plan', restaurant_id: p.restaurant_id, lines: p.lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity })) }).then((r) => r && setSuggestion(null));
                          }} className="mt-1 rounded bg-sky-500 px-2 py-1 font-semibold text-slate-950">Use this plan (replaces your own requests)</button>
                        </>
                      ) : <p className="text-red-200">{suggestion.infeasible?.message} Nothing was changed.</p>}
                    </div>
                  )}
                </div>
              )}
              {open && view.reserved_rules.count > 0 && (
                <button type="button" disabled={busy} onClick={() => { if (window.confirm('Remove the restrictions you stated for people who have not joined? Do this only if those people joined or are not coming.')) void act({ action: 'settings', clear_reserved_rules: true }); }}
                  className="text-slate-400 hover:text-amber-200">Clear host-stated rules for unjoined spots</button>
              )}
              {open && (
                <div>
                  {view.blockers.length > 0 ? (
                    <ul className="list-disc pl-4 text-slate-300" aria-label="Before approving">{view.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                  ) : <p className="text-emerald-200">Everyone is ready and nothing conflicts.</p>}
                  {view.portion_mismatch && (
                    <div className="mt-1 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-100" aria-label="Portion check">
                      <p>Requests add up to <strong>{view.portion_mismatch.requested}</strong> portions; <strong>{view.portion_mismatch.planned}</strong> were planned ({view.joined_count} joined{view.reserved_portions ? `, ${view.reserved_portions} reserved` : ''}).</p>
                      <label className="mt-1 flex items-center gap-1"><input type="checkbox" checked={acceptPortions} onChange={(e) => setAcceptPortions(e.target.checked)} /> Order {view.portion_mismatch.requested} portions anyway</label>
                    </div>
                  )}
                  <button type="button" disabled={busy || view.blockers.length > 0 || (!!view.portion_mismatch && !acceptPortions)}
                    onClick={() => void act({ action: 'freeze', ...(view.portion_mismatch ? { accept_portion_difference: acceptPortions } : {}) }).then(() => setAcceptPortions(false))}
                    className="mt-1 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50">Approve v{view.revision}</button>
                </div>
              )}
              {view.status === 'frozen' && (
                <div>
                  {!reviewing ? (
                    <button type="button" onClick={() => { setCart(null); setReviewing(true); void loadCart(); }} className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950">Review import into my cart</button>
                  ) : (
                    <div className="space-y-1" aria-label="Import review">
                      <p className="font-semibold text-slate-200">Your cart now</p>
                      {!cart ? <p className="text-slate-500">Loading your cart…</p>
                        : cart.items.length ? <ul>{cart.items.map((i) => <li key={i.dish_id}>{i.quantity}× {i.dish_name} (₹{i.line_total_inr})</li>)}<li className="text-slate-400">{cart.restaurant_name} · ₹{cart.total_inr}</li></ul>
                        : <p className="text-slate-500">Empty</p>}
                      <p className="font-semibold text-slate-200">Becomes</p>
                      <ul>{view.lines.map((l) => <li key={l.dish_id}>{l.quantity}× {l.name} (₹{l.line_total_inr})</li>)}<li>Total ₹{view.total_inr}</li></ul>
                      <p className="text-slate-400">The cart is then locked to this version. This does not place an order: preview and confirm in chat.</p>
                      <button type="button" disabled={busy || !cart} onClick={async () => {
                        const r = (await act({ expected_cart_version: cart!.cart_version, ...(cart!.items.length ? { on_conflict: 'replace' } : {}) }, `/api/groups/${id}/apply`)) as { cart?: Cart } | null;
                        if (r?.cart) { setReviewing(false); setNotice(`Web action: group order imported into your cart (₹${r.cart.total_inr}). No order was placed. Open chat and say "preview order".`); }
                      }} className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50">{!cart ? 'Loading…' : cart.items.length ? 'Replace my cart with this' : 'Apply to my cart'}</button>
                      <button type="button" onClick={() => setReviewing(false)} className="ml-2 text-slate-400">Keep my cart</button>
                    </div>
                  )}
                </div>
              )}
              {view.status === 'applied' && <p className="text-emerald-200">In your cart. <Link href="/chat" className="underline">Open chat</Link> to preview and confirm.</p>}
              {(view.status === 'frozen' || view.status === 'applied') && (
                <button type="button" disabled={busy} onClick={() => void act({ action: 'reopen' })} className="rounded border border-slate-600 px-2 py-1">Reopen for changes</button>
              )}
              <button type="button" disabled={busy} onClick={async () => {
                if (!window.confirm('Abandon this group? Its imported cart (if any) is cleared; any other cart stays.')) return;
                const res = await fetch(`/api/groups/${id}/abandon`, { method: 'POST' });
                const b = (await res.json().catch(() => ({}))) as { cart_cleared?: boolean; message?: string };
                if (!res.ok) setError(b.message ?? 'Could not abandon.'); else { setNotice(b.cart_cleared ? 'Group abandoned; its cart was cleared.' : 'Group abandoned; your cart was not touched.'); sync.current?.pokeNow(); }
              }} className="block text-red-300 hover:underline">Abandon group</button>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
