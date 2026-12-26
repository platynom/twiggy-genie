'use client';

/**
 * What: "Why this?" evidence and "What the assistant saw" panels under a preview message.
 * Why: Shows the facts behind a preview (catalog checks, search position, limits) and the exact
 *      tool text a model is given, so a user can see that restaurant-written text never reaches it.
 * Called by: src/components/chat/MessageFeed.tsx.
 */
import type { AssistantSawStep, PreviewEvidence } from './types';
import { TOOL_LABELS } from './types';

const STATUS: Record<string, { mark: string; cls: string; sr: string }> = {
  pass: { mark: '✓', cls: 'text-emerald-300', sr: 'passed' },
  fail: { mark: '✗', cls: 'text-red-300', sr: 'did not pass' },
  unknown: { mark: '?', cls: 'text-amber-300', sr: 'unknown' },
  not_applicable: { mark: '–', cls: 'text-slate-500', sr: 'not applicable' },
};

export function WhyThisPanel({ evidence }: { evidence: PreviewEvidence }) {
  const s = evidence.search;
  return (
    <details className="group mt-2 w-full overflow-hidden rounded-xl border border-white/[0.06] bg-ink-950/60 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 font-medium text-muted hover:text-fg"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-brand-500/15 text-[10px] font-bold text-brand-300" aria-hidden>?</span>Why this?<span className="ml-auto text-[10px] text-subtle group-open:hidden">checks and search facts</span></summary>
      <div className="space-y-2.5 border-t border-white/[0.05] px-3 py-2.5 leading-relaxed text-muted">
        <ul className="space-y-1" aria-label="Checks">
          {evidence.checks.map((c) => (
            <li key={c.id} className="flex gap-2">
              <span className={STATUS[c.status].cls} aria-hidden>{STATUS[c.status].mark}</span>
              <span><span className="font-semibold text-slate-200">{c.label}</span>
                <span className="sr-only"> {STATUS[c.status].sr}</span>: {c.detail}</span>
            </li>
          ))}
        </ul>
        <p>
          <span className="font-semibold text-slate-200">How it was found: </span>
          {s
            ? `Search (step ${s.step}${Object.keys(s.filters).length ? `, filters ${Object.entries(s.filters).map(([k, v]) => `${k}=${String(v)}`).join(', ')}` : ''}) returned ${s.returned} of ${s.total_results ?? '?'} restaurants; this was #${s.position}`
              + `${s.compliant_dishes_count !== null ? `, with ${s.compliant_dishes_count} dishes allowed for you` : ''}${s.distance_km !== null ? `, ${s.distance_km} km away` : ''}.`
            : 'No search ran in this turn; the restaurant came from earlier in the conversation or your request.'}
        </p>
        {evidence.menu_context && (
          <p>
            <span className="font-semibold text-slate-200">At this restaurant: </span>
            {evidence.menu_context.allowed_dishes} dishes allowed for you, {evidence.menu_context.blocked_dishes} blocked by your profile.
            {evidence.menu_context.cheaper_allowed.length > 0 &&
              ` Cheaper allowed options: ${evidence.menu_context.cheaper_allowed.map((d) => `${d.name} ₹${d.price_inr}`).join(', ')}.`}
          </p>
        )}
        <p className="text-[10px] text-slate-500">Sources: {evidence.sources.join(' · ')}. Built by the server, not written by the model.</p>
      </div>
    </details>
  );
}

export function AssistantSawPanel({ steps, withheld, onShowRestaurantText }: {
  steps: AssistantSawStep[];
  withheld: Array<{ id: string; flags: string[] }>;
  onShowRestaurantText: (id: string) => void;
}) {
  const flagged = new Map<string, string[]>();
  for (const st of steps) for (const f of st.content_flags) if (f.id.startsWith('R')) flagged.set(f.id, f.flags);
  for (const w of withheld) flagged.set(w.id, Array.from(new Set([...(flagged.get(w.id) ?? []), ...w.flags])));
  const policies = Array.from(new Set(steps.map((s) => s.description_policy).filter(Boolean)));
  // Offer the restaurant's own text first for flagged restaurants, then others seen this turn.
  const seen = Array.from(new Set(steps.flatMap((s) => s.model_input.match(/\bR\d{3}\b/g) ?? [])));
  const restaurantIds = Array.from(new Set([...flagged.keys(), ...seen])).slice(0, 6);
  return (
    <details className="group mt-2 w-full overflow-hidden rounded-xl border border-white/[0.06] bg-ink-950/60 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 font-medium text-muted hover:text-fg"><span className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-500/15 text-[10px] font-bold text-sky-300" aria-hidden>i</span>What the assistant saw<span className="ml-auto text-[10px] text-subtle group-open:hidden">exact tool text</span></summary>
      <div className="space-y-2.5 border-t border-white/[0.05] px-3 py-2.5 leading-relaxed text-muted">
        <p>
          Restaurant descriptions: <span className="font-semibold text-emerald-300">withheld from the assistant</span>
          {policies.length ? ` (policy: ${policies.join(', ')})` : ''}. Below is the exact tool text a live model is given.
        </p>
        {flagged.size > 0 && (
          <p className="text-amber-200">
            Instruction-like or flagged text was withheld from the assistant for: {Array.from(flagged.entries()).map(([id, f]) => `${id} (${f.join(', ')})`).join('; ')}.
          </p>
        )}
        <ol className="space-y-1.5">
          {steps.map((st) => (
            <li key={st.step}>
              <div className={st.ok ? 'text-emerald-300' : 'text-red-300'}>{st.step}. {TOOL_LABELS[st.tool] ?? st.tool}</div>
              <pre className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-ink-900 p-2 text-[10px] text-muted scroll-thin">{st.model_input}</pre>
            </li>
          ))}
        </ol>
        {restaurantIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400">Restaurant&apos;s own text, sanitised (shown to you only, never to the assistant):</span>
            {restaurantIds.map((id) => (
              <button key={id} type="button" onClick={() => onShowRestaurantText(id)} className="rounded-md border border-white/10 px-2 py-0.5 hover:border-brand-400">
                {id}
              </button>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
