'use client';

/**
 * What: "Plan a meal" card: editable request form, plan options, cart-change review and apply.
 * Why: Planning is read-only; only "Apply" changes the cart (one server transaction) and it never
 *      places an order. Totals shown here are display only; the server re-checks everything.
 * Called by: src/app/chat/page.tsx (remounted with a new key when chat supplies a new request).
 */
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { CartView } from './types';

type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface PlanFormValue {
  portions: number | null;
  cap_inr: number | null;
  city?: string | null;
  extra_diners: Array<{ diet: Diet; allergens: string[] }>;
  cuisine?: string | null;
  max_spice?: number | null;
  max_eta_minutes?: number | null;
}
interface PlanLine { dish_id: string; name: string; quantity: number; unit_price_inr: number; line_total_inr: number; dessert_like: boolean }
interface Proposal {
  restaurant_id: string; restaurant_name: string; lines: PlanLine[]; portions: number; total_inr: number;
  per_person_paise: number; remaining_inr: number | null; eta_minutes: number; meal_suitability: string; reasons: string[];
}
export interface ProposeResponse {
  city: string;
  request: PlanFormValue & { portions: number };
  diner_count_with_rules: number;
  result: {
    ok: boolean; primary: Proposal | null; scope: string; policy: string;
    alternatives: Array<{ label: 'lower_cost' | 'earlier_arrival'; proposal: Proposal }>;
    infeasible: null | { code: string; message: string; cheapest?: Proposal; gap_inr?: number; removed?: Record<string, number> };
    stats: { restaurants_considered: number; eligible_dishes: number; candidates_evaluated: number };
  };
  current_cart: CartView;
  cart_version: string;
}
export interface ApplyResult { cart: CartView & { cart_version?: string }; cart_version: string; attached_plan: { label: string } }

const CUISINES = ['', 'South Indian', 'North Indian', 'Chinese', 'Biryani', 'Street Food', 'Healthy', 'Seafood'];
const rupees = (paise: number) => `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
const LABELS: Record<string, string> = { primary: 'Suggested', lower_cost: 'Lower cost', earlier_arrival: 'Earlier arrival' };

function bodyFrom(form: PlanFormValue, avoidText: string): PlanFormValue {
  const allergens = avoidText.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const diners = form.extra_diners.filter((d) => d.allergens.length === 0);
  return { ...form, extra_diners: allergens.length ? [...diners, { diet: 'nonveg', allergens }] : diners };
}

function ProposalView({ p, label, selected, onSelect }: { p: Proposal; label: string; selected: boolean; onSelect: () => void }) {
  return (
    <label className={`block cursor-pointer rounded-lg border p-2.5 ${selected ? 'border-amber-400 bg-amber-950/20' : 'border-slate-700 bg-slate-950/60'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <input type="radio" name="plan-option" checked={selected} onChange={onSelect} />
          <span className="font-semibold text-white">{LABELS[label] ?? label}: {p.restaurant_name}</span>
        </span>
        <span className="font-semibold text-amber-300">₹{p.total_inr}</span>
      </div>
      <ul className="mt-1 text-slate-300">
        {p.lines.map((l) => <li key={l.dish_id}>{l.quantity}× {l.name} <span className="text-slate-500">({l.dish_id}, ₹{l.unit_price_inr})</span>{l.dessert_like ? <span className="text-amber-300"> · dessert-like</span> : null}</li>)}
      </ul>
      <p className="mt-1 text-slate-400">
        {rupees(p.per_person_paise)} per portion{p.remaining_inr !== null ? ` · ₹${p.remaining_inr} left of the cap` : ''} · ETA ~{p.eta_minutes} min
      </p>
      <details className="mt-1">
        <summary className="cursor-pointer text-slate-400 hover:text-white">Why this?</summary>
        <ul className="mt-1 list-disc pl-4 text-slate-300">{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      </details>
    </label>
  );
}

export function PlanCard({ initial, proposal: incoming, currentCart, onClose, onApplied, onNotice, groupsEnabled = false }: {
  initial: PlanFormValue;
  proposal: ProposeResponse | null;
  currentCart: CartView | null;
  onClose: () => void;
  onApplied: (result: ApplyResult) => void;
  onNotice: (text: string) => void;
  groupsEnabled?: boolean;
}) {
  const [form, setForm] = useState<PlanFormValue>(initial);
  const [avoidText, setAvoidText] = useState(initial.extra_diners.flatMap((d) => d.allergens).join(', '));
  const [proposal, setProposal] = useState<ProposeResponse | null>(incoming);
  const [choice, setChoice] = useState<string>('primary');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  // Which inputs produced the shown proposal. Any material change makes it stale: nothing based on
  // it can be reviewed, applied or turned into a group until the plan is recalculated.
  const inputKey = (f: PlanFormValue, avoid: string) => JSON.stringify(bodyFrom(f, avoid));
  const [proposalKey, setProposalKey] = useState<string | null>(incoming ? inputKey(initial, initial.extra_diners.flatMap((d) => d.allergens).join(', ')) : null);
  const requestSeq = useRef(0);


  const dietCount = (diet: Diet) => form.extra_diners.filter((d) => d.diet === diet && d.allergens.length === 0).length;
  function setDietCount(diet: Diet, n: number) {
    const others = form.extra_diners.filter((d) => !(d.diet === diet && d.allergens.length === 0));
    setForm({ ...form, extra_diners: [...others, ...Array.from({ length: Math.max(0, n) }, () => ({ diet, allergens: [] as string[] }))] });
  }
  const fresh = proposal !== null && proposalKey === inputKey(form, avoidText);

  async function findPlan() {
    if (!form.portions) { setError('How many portions should I plan?'); return; }
    if (!Number.isInteger(form.portions) || form.portions < 1 || form.portions > 20) {
      setError(`Plans cover 1 to 20 portions; you entered ${form.portions}. Choose a smaller party, or split it into two orders.`);
      setProposal(null); setProposalKey(null);
      return;
    }
    const seq = ++requestSeq.current;
    const key = inputKey(form, avoidText);
    setBusy(true); setError(null); setReview(false);
    // The previous result is withdrawn at once; a failure never brings it back.
    setProposal(null); setProposalKey(null);
    try {
      const res = await fetch('/api/plan/propose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyFrom(form, avoidText)) });
      const body = await res.json();
      if (seq !== requestSeq.current) return; // a newer request superseded this one
      if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
      setProposal(body as ProposeResponse);
      setProposalKey(key);
      setChoice('primary');
    } catch (e) {
      if (seq === requestSeq.current) setError(e instanceof Error ? e.message : String(e));
    } finally { if (seq === requestSeq.current) setBusy(false); }
  }

  const options = proposal?.result.ok && proposal.result.primary
    ? [{ key: 'primary', p: proposal.result.primary }, ...proposal.result.alternatives.map((a) => ({ key: a.label, p: a.proposal }))]
    : [];
  const chosen = options.find((o) => o.key === choice)?.p ?? null;
  const cartNow = proposal?.current_cart ?? currentCart;
  const cartHasItems = (cartNow?.items.length ?? 0) > 0;
  const sameRestaurant = cartNow?.restaurant_id === chosen?.restaurant_id;
  // "Add to my current items": the real merged result, its total and the cap status.
  const merged = chosen && cartNow && sameRestaurant
    ? (() => {
      const qty = new Map(cartNow.items.map((i) => [i.dish_id, { name: i.dish_name, q: i.quantity, unit: i.unit_price_inr }]));
      for (const l of chosen.lines) {
        const prev = qty.get(l.dish_id);
        qty.set(l.dish_id, { name: l.name, q: (prev?.q ?? 0) + l.quantity, unit: l.unit_price_inr });
      }
      const rows = [...qty.entries()].map(([id, v]) => ({ id, ...v, line: v.q * v.unit }));
      return { rows, total: rows.reduce((t, r) => t + r.line, 0) };
    })()
    : null;

  /** The review compares against the cart as it is NOW (it may have changed in another client since planning). */
  async function openReview() {
    if (!proposal || !fresh) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      if (res.ok) {
        const cart = (await res.json()) as CartView & { cart_version?: string };
        setProposal((p) => (p ? { ...p, current_cart: cart, cart_version: cart.cart_version ?? p.cart_version } : p));
      }
      setReview(true);
    } finally { setBusy(false); }
  }

  async function apply(onConflict?: 'replace' | 'keep') {
    if (!proposal || !chosen || !fresh) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/plan/apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: proposal.request, restaurant_id: chosen.restaurant_id,
          lines: chosen.lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity })),
          expected_cart_version: proposal.cart_version, on_conflict: onConflict, expected_total_inr: chosen.total_inr,
        }),
      });
      const body = await res.json();
      if (res.status === 409 && body.current_cart) {
        // Something changed: show the new current cart and ask again. Never apply silently.
        setProposal({ ...proposal, current_cart: body.current_cart, cart_version: body.cart_version ?? proposal.cart_version });
        setError(`${body.message} ${body.next_step}`);
        return;
      }
      if (!res.ok) throw new Error([body.message, body.next_step].filter(Boolean).join(' '));
      onApplied(body as ApplyResult);
      onNotice(`Web action: meal plan applied to your cart (₹${(body as ApplyResult).cart.total_inr}, ${chosen.portions} portions). No order was placed. Say "preview order" when you're ready.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  async function startGroup() {
    if (!proposal || !chosen || !fresh) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/groups', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planned_portions: chosen.portions, cap_inr: proposal.request.cap_inr, city: proposal.city, cuisine: proposal.request.cuisine ?? null,
          max_spice: proposal.request.max_spice ?? null, max_eta_minutes: proposal.request.max_eta_minutes ?? null,
          restaurant_id: chosen.restaurant_id, reserved_diners: proposal.request.extra_diners, seed_lines: chosen.lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity })),
        }),
      });
      const body = (await res.json()) as { id?: string; message?: string };
      if (!res.ok || !body.id) throw new Error(body.message ?? `HTTP ${res.status}`);
      router.push(`/groups/${body.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  const inf = proposal?.result.infeasible;
  return (
    <section aria-labelledby="plan-card-title" className="border-t border-slate-800 bg-slate-950/80 px-4 py-3 text-xs text-slate-300">
      <div className="flex items-center justify-between">
        <h2 id="plan-card-title" className="text-sm font-semibold text-white">Plan a meal</h2>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">Close</button>
      </div>
      <p className="mt-0.5 text-slate-400">Every dish must suit every diner; one restaurant; one portion per person (you can change the count). Your own profile rules always apply.</p>

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-0.5">Portions
          <input type="number" min={1} max={20} value={form.portions ?? ''} onChange={(e) => setForm({ ...form, portions: e.target.value ? Number(e.target.value) : null })} className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">Total cap (₹)
          <input type="number" min={1} value={form.cap_inr ?? ''} onChange={(e) => setForm({ ...form, cap_inr: e.target.value ? Number(e.target.value) : null })} placeholder="none" className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">City
          <input value={form.city ?? ''} onChange={(e) => setForm({ ...form, city: e.target.value || null })} placeholder="your profile city" className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">Cuisine
          <select value={form.cuisine ?? ''} onChange={(e) => setForm({ ...form, cuisine: e.target.value || null })} className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white">
            {CUISINES.map((c) => <option key={c} value={c}>{c || 'Any'}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">Jain diners
          <input type="number" min={0} max={20} value={dietCount('jain')} onChange={(e) => setDietCount('jain', Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">Vegetarian diners
          <input type="number" min={0} max={20} value={dietCount('veg')} onChange={(e) => setDietCount('veg', Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">Avoid (allergens)
          <input value={avoidText} onChange={(e) => setAvoidText(e.target.value)} placeholder="peanut, dairy" className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white" />
        </label>
        <label className="flex flex-col gap-0.5">Spice / arrive within
          <span className="flex gap-1">
            <select aria-label="Maximum spice" value={form.max_spice ?? ''} onChange={(e) => setForm({ ...form, max_spice: e.target.value === '' ? null : Number(e.target.value) })} className="w-1/2 rounded border border-slate-700 bg-slate-950 px-1 py-1 text-white">
              <option value="">Any</option><option value="1">Mild</option><option value="2">Medium</option>
            </select>
            <input aria-label="Arrive within minutes" type="number" min={10} max={240} value={form.max_eta_minutes ?? ''} onChange={(e) => setForm({ ...form, max_eta_minutes: e.target.value ? Number(e.target.value) : null })} placeholder="min" className="w-1/2 rounded border border-slate-700 bg-slate-950 px-1 py-1 text-white" />
          </span>
        </label>
      </div>
      <button type="button" disabled={busy} onClick={() => void findPlan()} className="mt-2 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60">
        {busy && !review ? 'Checking…' : proposal ? 'Plan again' : 'Find a plan'}
      </button>

      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}

      {proposal && (
        <div className="mt-2 space-y-2" aria-live="polite">
          <p className="text-slate-400">
            Checked {proposal.result.stats.restaurants_considered} open restaurants in {proposal.city} ({proposal.result.stats.eligible_dishes} dishes suit everyone). Scope: {proposal.result.scope}
          </p>
          {inf && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/20 p-2.5 text-red-100">
              <p className="font-semibold">That won&apos;t fit.</p>
              <p>{inf.message}</p>
              {inf.cheapest && (
                <p className="mt-1">Cheapest safe option: {inf.cheapest.lines.map((l) => `${l.quantity}× ${l.name}`).join(', ')} from {inf.cheapest.restaurant_name} at ₹{inf.cheapest.total_inr} (₹{inf.gap_inr} over).</p>
              )}
              <p className="mt-1 text-red-200/80">Diet and allergy rules are never relaxed. You can raise the cap or plan fewer portions. Nothing was added.</p>
            </div>
          )}
          {proposal && !fresh && (
            <p role="status" className="rounded border border-amber-500/40 bg-amber-950/30 p-2 text-amber-100">You changed the inputs. Plan again before reviewing or applying; the options below are for the old inputs.</p>
          )}
          {options.map((o) => <ProposalView key={o.key} p={o.p} label={o.key} selected={choice === o.key} onSelect={() => { setChoice(o.key); setReview(false); }} />)}

          {chosen && (!review || !fresh) && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!fresh || busy} onClick={() => void openReview()} className="rounded-lg border border-amber-400 px-3 py-1.5 font-semibold text-amber-200 hover:bg-amber-950/40">
                Review cart changes
              </button>
              {groupsEnabled && (
                <button type="button" disabled={busy || !fresh} onClick={() => void startGroup()} className="rounded-lg border border-sky-400 px-3 py-1.5 text-sky-200 hover:bg-sky-950/40 disabled:opacity-60" title="Friends join with a link and add their own restrictions and requests">
                  Start a group with this plan
                </button>
              )}
            </div>
          )}
          {chosen && review && fresh && (
            <div className="rounded-lg border border-slate-700 bg-slate-900/70 p-2.5" aria-label="Cart changes">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="font-semibold text-slate-200">Your cart now</p>
                  {cartHasItems
                    ? <ul>{cartNow!.items.map((i) => <li key={i.dish_id}>{i.quantity}× {i.dish_name} (₹{i.line_total_inr})</li>)}<li className="text-slate-400">{cartNow!.restaurant_name} · ₹{cartNow!.total_inr}</li></ul>
                    : <p className="text-slate-500">Empty</p>}
                </div>
                <div>
                  <p className="font-semibold text-slate-200">After applying this plan</p>
                  <ul>{chosen.lines.map((l) => <li key={l.dish_id}>{l.quantity}× {l.name} (₹{l.line_total_inr})</li>)}<li className="text-slate-400">{chosen.restaurant_name} · ₹{chosen.total_inr}{cartHasItems && sameRestaurant ? ' (if replacing)' : ''}</li></ul>
                </div>
              </div>
              {merged && cartHasItems && (
                <div className="mt-1.5" aria-label="If added to current items">
                  <p className="font-semibold text-slate-200">If added to your current items</p>
                  <ul>{merged.rows.map((r) => <li key={r.id}>{r.q}× {r.name} (₹{r.line})</li>)}</ul>
                  <p className={proposal.request.cap_inr !== null && merged.total > proposal.request.cap_inr ? 'text-red-300' : 'text-slate-400'}>
                    Combined ₹{merged.total}{proposal.request.cap_inr !== null ? (merged.total > proposal.request.cap_inr ? ` — over the ₹${proposal.request.cap_inr} cap by ₹${merged.total - proposal.request.cap_inr}; the server will refuse it` : ` — within the ₹${proposal.request.cap_inr} cap`) : ''}
                  </p>
                </div>
              )}
              <p className="mt-1.5 text-slate-400">The plan&apos;s restrictions stay attached to the cart until you order or leave the plan. This does not place an order.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {!cartHasItems && <button type="button" disabled={busy || !fresh} onClick={() => void apply()} className="rounded-lg bg-amber-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-60">Apply {chosen.restaurant_name} plan (₹{chosen.total_inr})</button>}
                {cartHasItems && <button type="button" disabled={busy || !fresh} onClick={() => void apply('replace')} className="rounded-lg bg-amber-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-60">Replace my cart with this plan (₹{chosen.total_inr})</button>}
                {cartHasItems && sameRestaurant && merged && <button type="button" disabled={busy || !fresh} onClick={() => void apply('keep')} className="rounded-lg border border-amber-400 px-3 py-1.5 text-amber-200 disabled:opacity-60">Add to my current items (₹{merged.total})</button>}
                <button type="button" onClick={() => setReview(false)} className="px-2 text-slate-300 hover:text-white">{cartHasItems ? 'Keep my cart as it is' : 'Back'}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
