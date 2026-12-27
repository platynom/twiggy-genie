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
import { DishPhoto } from './DishPhoto';
import { Icon, type IconName } from '../ui/Icon';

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

const BADGE: Record<string, { icon: IconName; cls: string }> = {
  primary: { icon: 'sparkle', cls: 'bg-brand-500/15 text-brand-200 ring-brand-400/40' },
  lower_cost: { icon: 'wallet', cls: 'bg-ok/10 text-ok ring-ok/30' },
  earlier_arrival: { icon: 'clock', cls: 'bg-sky-500/10 text-sky-200 ring-sky-400/30' },
};

function ProposalView({ p, label, selected, onSelect }: { p: Proposal; label: string; selected: boolean; onSelect: () => void }) {
  const badge = BADGE[label] ?? BADGE.primary;
  return (
    <label className={`relative block cursor-pointer rounded-2xl p-4 ring-1 transition ${selected ? 'bg-brand-500/[0.06] ring-brand-400/70 shadow-[0_10px_30px_-18px_rgba(255,180,32,0.8)]' : 'bg-ink-900 ring-white/[0.07] hover:ring-white/20'}`}>
      <input type="radio" name="plan-option" checked={selected} onChange={onSelect} className="peer sr-only" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className={`flex h-4 w-4 items-center justify-center rounded-full ring-1 ${selected ? 'bg-brand-500 text-(--on-brand) ring-brand-400' : 'ring-white/25'}`} aria-hidden="true">{selected && <Icon name="check" size={10} strokeWidth={3} />}</span>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.cls}`}><Icon name={badge.icon} size={12} />{LABELS[label] ?? label}</span>
          </span>
          <p className="mt-2 truncate font-display text-[15px] font-bold text-fg"><span className="sr-only">{LABELS[label] ?? label}: </span>{p.restaurant_name}</p>
        </div>
        <div className="text-right">
          <p className="font-display text-lg font-extrabold tabular-nums text-fg">₹{p.total_inr.toLocaleString('en-IN')}</p>
          <p className="text-[11px] text-subtle">{rupees(p.per_person_paise)} per portion</p>
        </div>
      </div>
      <ul className="mt-3 space-y-1">
        {p.lines.map((l) => (
          <li key={l.dish_id} className="flex items-center justify-between gap-3 text-[13px]">
            <DishPhoto name={l.name} className="h-12 w-12 flex-none rounded-xl" />
            <span className="min-w-0 flex-1 text-slate-200"><span className="font-semibold tabular-nums text-brand-300">{l.quantity}×</span> {l.name}{l.dessert_like ? <span className="text-warn"> · dessert-like</span> : null} <span className="text-[11px] text-subtle">({l.dish_id}, ₹{l.unit_price_inr})</span></span>
            <span className="flex-none tabular-nums text-muted">₹{l.line_total_inr}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        <span className="chip"><Icon name="clock" size={12} />ETA ~{p.eta_minutes} min</span>
        {p.remaining_inr !== null && <span className="chip"><Icon name="wallet" size={12} />₹{p.remaining_inr} left of the cap</span>}
        <span className="chip"><Icon name="users" size={12} />{p.portions} portions</span>
      </div>
      <details className="group mt-2.5 text-[12px]" onClick={(e) => e.stopPropagation()}>
        <summary className="cursor-pointer list-none font-medium text-muted hover:text-fg"><span className="mr-1 inline-block transition group-open:rotate-90">›</span>Why this?</summary>
        <ul className="mt-1.5 space-y-1 pl-3 text-muted">{p.reasons.map((r) => <li key={r} className="flex gap-1.5"><Icon name="check" size={12} className="mt-0.5 text-ok" />{r}</li>)}</ul>
      </details>
    </label>
  );
}

const ALLERGEN_CHIPS = ['dairy', 'gluten', 'peanut', 'tree_nut', 'egg', 'soy', 'shellfish'];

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
    // Typing is not limited by the input's max: a long number here would build a huge array.
    const count = Math.min(20, Math.max(0, Math.trunc(n) || 0));
    setForm({ ...form, extra_diners: [...others, ...Array.from({ length: count },() => ({ diet, allergens: [] as string[] }))] });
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
    } catch {
      setError('Could not read your current cart. Check your connection and try again.');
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
  const avoidList = avoidText.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const vegN = dietCount('veg');
  const jainN = dietCount('jain');
  const toggleAllergen = (a: string) => {
    const has = avoidList.some((x) => x.toLowerCase().replace(/[\s-]/g, '_') === a);
    setAvoidText((has ? avoidList.filter((x) => x.toLowerCase().replace(/[\s-]/g, '_') !== a) : [...avoidList, a]).join(', '));
  };
  return (
    <section aria-labelledby="plan-card-title" className="overflow-hidden rounded-2xl bg-ink-900/95 text-xs text-muted ring-1 ring-white/[0.08] shadow-lift animate-rise">
      <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] bg-gradient-to-r from-brand-500/[0.08] to-transparent px-4 py-3.5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-brand-500/15 text-brand-300 ring-1 ring-brand-400/30"><Icon name="plan" size={18} /></span>
          <div>
            <h2 id="plan-card-title" className="text-base font-bold text-fg">Plan a meal</h2>
            <p className="mt-0.5 leading-relaxed text-subtle">One restaurant, one portion per person. Every dish must suit every diner, and your own profile rules always apply.</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 flex-none items-center justify-center rounded-lg text-muted hover:bg-white/[0.06] hover:text-fg"><Icon name="x" size={16} /></button>
      </div>

      <div className="px-4 py-4">
        {/* What Genie understood (the current inputs) */}
        <ul className="flex flex-wrap gap-1.5" aria-label="Current plan request">
          <li className="chip border-brand-400/30 text-brand-200"><Icon name="users" size={12} />{form.portions ?? '?'} portions</li>
          <li className="chip"><Icon name="wallet" size={12} />{form.cap_inr ? `₹${form.cap_inr.toLocaleString('en-IN')} total cap` : 'No cap'}</li>
          <li className="chip"><Icon name="home" size={12} />{form.city || 'Your profile city'}</li>
          {form.cuisine && <li className="chip">{form.cuisine}</li>}
          {vegN > 0 && <li className="chip"><span className="veg-dot text-ok" />{vegN} vegetarian</li>}
          {jainN > 0 && <li className="chip"><span className="veg-dot text-ok" />{jainN} Jain</li>}
          {avoidList.map((a) => <li key={a} className="chip border-bad/30 text-bad/90"><Icon name="alert" size={12} />Avoid {a.replace(/_/g, ' ')}</li>)}
          {form.max_spice != null && <li className="chip">{form.max_spice === 1 ? 'Mild' : 'Up to medium'} spice</li>}
          {form.max_eta_minutes != null && <li className="chip"><Icon name="clock" size={12} />Within {form.max_eta_minutes} min</li>}
        </ul>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="flex flex-col"><span className="label">Portions</span>
            <input type="number" min={1} max={20} value={form.portions ?? ''} onChange={(e) => setForm({ ...form, portions: e.target.value ? Number(e.target.value) : null })} className="field py-2" />
          </label>
          <label className="flex flex-col"><span className="label">Total cap (₹)</span>
            <input type="number" min={1} value={form.cap_inr ?? ''} onChange={(e) => setForm({ ...form, cap_inr: e.target.value ? Number(e.target.value) : null })} placeholder="none" className="field py-2" />
          </label>
          <label className="flex flex-col"><span className="label">City</span>
            <input value={form.city ?? ''} onChange={(e) => setForm({ ...form, city: e.target.value || null })} placeholder="your profile city" className="field py-2" />
          </label>
          <label className="flex flex-col"><span className="label">Cuisine</span>
            <select value={form.cuisine ?? ''} onChange={(e) => setForm({ ...form, cuisine: e.target.value || null })} className="field py-2">
              {CUISINES.map((c) => <option key={c} value={c}>{c || 'Any'}</option>)}
            </select>
          </label>
          <label className="flex flex-col"><span className="label">Vegetarian diners</span>
            <input type="number" min={0} max={20} value={vegN} onChange={(e) => setDietCount('veg', Number(e.target.value))} className="field py-2" />
          </label>
          <label className="flex flex-col"><span className="label">Jain diners</span>
            <input type="number" min={0} max={20} value={jainN} onChange={(e) => setDietCount('jain', Number(e.target.value))} className="field py-2" />
          </label>
          <label className="col-span-2 flex flex-col"><span className="label">Avoid (allergens)</span>
            <input value={avoidText} onChange={(e) => setAvoidText(e.target.value)} placeholder="peanut, dairy" className="field py-2" />
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Quick allergens">
          <span className="text-[11px] text-subtle">Quick add:</span>
          {ALLERGEN_CHIPS.map((a) => {
            const on = avoidList.some((x) => x.toLowerCase().replace(/[\s-]/g, '_') === a);
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => toggleAllergen(a)}
                className={`chip chip-action ${on ? 'border-bad/40 bg-bad/10 text-bad' : ''}`}>{on ? <Icon name="check" size={11} /> : null}{a.replace('_', ' ')}</button>
            );
          })}
        </div>
        <details className="group mt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[12px] font-medium text-muted hover:text-fg"><Icon name="chevron" size={13} className="transition group-open:rotate-90" />Spice and arrival time</summary>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:max-w-sm">
            <label className="flex flex-col"><span className="label">Maximum spice</span>
              <select aria-label="Maximum spice" value={form.max_spice ?? ''} onChange={(e) => setForm({ ...form, max_spice: e.target.value === '' ? null : Number(e.target.value) })} className="field py-2">
                <option value="">Any</option><option value="1">Mild</option><option value="2">Medium</option>
              </select>
            </label>
            <label className="flex flex-col"><span className="label">Arrive within (min)</span>
              <input aria-label="Arrive within minutes" type="number" min={10} max={240} value={form.max_eta_minutes ?? ''} onChange={(e) => setForm({ ...form, max_eta_minutes: e.target.value ? Number(e.target.value) : null })} placeholder="any" className="field py-2" />
            </label>
          </div>
        </details>

        <div className="mt-4 flex items-center gap-3">
          <button type="button" disabled={busy} onClick={() => void findPlan()} className="btn btn-primary h-10 px-4">
            {busy && !review ? 'Checking…' : proposal ? 'Plan again' : 'Find a plan'}
          </button>
          {busy && !review && <span className="text-[11px] text-subtle" role="status">Checking open restaurants and every dish against these rules…</span>}
        </div>

        {error && <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-bad/10 p-3 text-bad"><Icon name="alert" size={14} className="mt-px" />{error}</p>}

        {proposal && (
          <div className="mt-4 space-y-3" aria-live="polite">
            <p className="flex items-start gap-2 text-[12px] leading-relaxed text-subtle">
              <Icon name="search" size={13} className="mt-0.5" />
              <span>Checked {proposal.result.stats.restaurants_considered} open restaurants in {proposal.city} ({proposal.result.stats.eligible_dishes} dishes suit everyone). Scope: {proposal.result.scope}</span>
            </p>
            {inf && (
              <div className="rounded-xl border border-bad/30 bg-bad/[0.07] p-3.5 text-[13px] leading-relaxed text-red-100">
                <p className="flex items-center gap-2 font-semibold text-bad"><Icon name="alert" size={15} />That won&apos;t fit.</p>
                <p className="mt-1">{inf.message}</p>
                {inf.cheapest && (
                  <p className="mt-1.5">Cheapest safe option: {inf.cheapest.lines.map((l) => `${l.quantity}× ${l.name}`).join(', ')} from {inf.cheapest.restaurant_name} at ₹{inf.cheapest.total_inr} (₹{inf.gap_inr} over).</p>
                )}
                <p className="mt-1.5 text-[12px] text-red-200/80">Diet and allergy rules are never relaxed. You can raise the cap or plan fewer portions. Nothing was added.</p>
              </div>
            )}
            {proposal && !fresh && (
              <p role="status" className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/[0.08] p-3 text-[13px] text-amber-100"><Icon name="info" size={15} className="mt-px text-warn" />You changed the inputs. Plan again before reviewing or applying; the options below are for the old inputs.</p>
            )}
            <div className={`grid gap-2.5 ${options.length > 1 ? 'xl:grid-cols-2' : ''} ${!fresh ? 'opacity-55' : ''}`}>
              {options.map((o) => <ProposalView key={o.key} p={o.p} label={o.key} selected={choice === o.key} onSelect={() => { setChoice(o.key); setReview(false); }} />)}
            </div>
            {options.length > 0 && <p className="text-[11px] text-subtle">Matches the dietary and allergen labels recorded in our menu data; it is not a certification.</p>}

            {chosen && (!review || !fresh) && (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!fresh || busy} onClick={() => void openReview()} className="btn btn-primary h-10 px-4">
                  Review cart changes
                </button>
                {groupsEnabled && (
                  <button type="button" disabled={busy || !fresh} onClick={() => void startGroup()} className="btn btn-secondary h-10 px-4" title="Friends join with a link and add their own restrictions and requests">
                    <Icon name="users" size={16} className="text-sky-300" />Start a group with this plan
                  </button>
                )}
              </div>
            )}
            {chosen && review && fresh && (
              <div className="rounded-2xl bg-ink-850 p-4 ring-1 ring-white/[0.08] animate-rise" aria-label="Cart changes">
                <p className="flex items-center gap-2 text-sm font-bold text-fg"><Icon name="cart" size={16} className="text-brand-300" />Review cart changes</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl bg-ink-950/60 p-3">
                    <p className="font-semibold text-slate-200">Your cart now</p>
                    {cartHasItems
                      ? <ul className="mt-1.5 space-y-0.5">{cartNow!.items.map((i) => <li key={i.dish_id}>{i.quantity}× {i.dish_name} (₹{i.line_total_inr})</li>)}<li className="pt-1 text-subtle">{cartNow!.restaurant_name} · ₹{cartNow!.total_inr}</li></ul>
                      : <p className="mt-1.5 text-subtle">Empty</p>}
                  </div>
                  <div className="rounded-xl bg-brand-500/[0.06] p-3 ring-1 ring-brand-400/20">
                    <p className="font-semibold text-slate-200">After applying this plan</p>
                    <ul className="mt-1.5 space-y-0.5">{chosen.lines.map((l) => <li key={l.dish_id}>{l.quantity}× {l.name} (₹{l.line_total_inr})</li>)}<li className="pt-1 text-subtle">{chosen.restaurant_name} · ₹{chosen.total_inr}{cartHasItems && sameRestaurant ? ' (if replacing)' : ''}</li></ul>
                  </div>
                </div>
                {merged && cartHasItems && (
                  <div className="mt-3 rounded-xl bg-ink-950/60 p-3" aria-label="If added to current items">
                    <p className="font-semibold text-slate-200">If added to your current items</p>
                    <ul className="mt-1.5 space-y-0.5">{merged.rows.map((r) => <li key={r.id}>{r.q}× {r.name} (₹{r.line})</li>)}</ul>
                    <p className={`mt-1.5 ${proposal.request.cap_inr !== null && merged.total > proposal.request.cap_inr ? 'text-bad' : 'text-subtle'}`}>
                      Combined ₹{merged.total}{proposal.request.cap_inr !== null ? (merged.total > proposal.request.cap_inr ? ` — over the ₹${proposal.request.cap_inr} cap by ₹${merged.total - proposal.request.cap_inr}; the server will refuse it` : ` — within the ₹${proposal.request.cap_inr} cap`) : ''}
                    </p>
                  </div>
                )}
                <p className="mt-3 flex items-start gap-2 text-[12px] text-subtle"><Icon name="info" size={13} className="mt-0.5" />This only changes your cart; it does not place an order. The plan&apos;s restrictions stay attached until you order or leave the plan.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {!cartHasItems && <button type="button" disabled={busy || !fresh} onClick={() => void apply()} className="btn btn-primary h-10 px-4">Apply {chosen.restaurant_name} plan (₹{chosen.total_inr})</button>}
                  {cartHasItems && <button type="button" disabled={busy || !fresh} onClick={() => void apply('replace')} className="btn btn-primary h-10 px-4">Replace my cart with this plan (₹{chosen.total_inr})</button>}
                  {cartHasItems && sameRestaurant && merged && <button type="button" disabled={busy || !fresh} onClick={() => void apply('keep')} className="btn btn-secondary h-10 px-4">Add to my current items (₹{merged.total})</button>}
                  <button type="button" onClick={() => setReview(false)} className="btn btn-ghost h-10 px-3">{cartHasItems ? 'Keep my cart as it is' : 'Back'}</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
