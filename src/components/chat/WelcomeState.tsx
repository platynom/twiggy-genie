'use client';

/**
 * What: The opening view of the chat: greeting, the profile Genie will respect, real time-of-day
 *       suggestions from GET /api/suggestions, and conversation starters.
 * Why: Replaces a plain paragraph with something useful on the first screen. Every dish shown comes
 *      from the server (diet- and allergen-safe for this profile); nothing is invented here.
 * Called by: MessageFeed (in place of the stored welcome message).
 */
import { useEffect, useState } from 'react';
import { Thali } from '../home/Thali';
import { Icon } from '../ui/Icon';

export interface ProfileSummary { name: string; diet: string; city: string; default_budget: number; allergens: string[] }
interface Suggestion { dish_id: string; dish_name: string; restaurant_name: string; price_inr: number; eta_minutes: number }

const DIET_LABEL: Record<string, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg' };

export function WelcomeState({ profile, onPrompt, plannerEnabled, onPlan, usualLabel, onUsual }: {
  profile: ProfileSummary | null;
  onPrompt: (text: string) => void;
  plannerEnabled: boolean;
  onPlan: () => void;
  usualLabel: string | null;
  onUsual: () => void;
}) {
  const [slot, setSlot] = useState<{ label: string; items: Suggestion[] } | null>(null);
  useEffect(() => {
    let live = true;
    void fetch('/api/suggestions').then(async (r) => {
      if (!r.ok || !live) return;
      const j = (await r.json()) as { label: string; suggestions: Suggestion[] };
      setSlot({ label: j.label, items: (j.suggestions ?? []).slice(0, 3) });
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const first = profile?.name.split(/\s+/)[0];
  const budget = profile ? `₹${profile.default_budget.toLocaleString('en-IN')}` : null;
  const starters = [
    budget ? `Something good under ${budget}` : 'Something good for dinner',
    'Find spicy veg dinner under ₹400',
    'Find a mild vegetarian meal under ₹350',
  ];

  return (
    <div className="mx-auto w-full max-w-2xl animate-rise py-4 sm:py-8">
      <div className="flex items-center gap-4 sm:gap-6">
        <Thali className="w-20 flex-none sm:w-36" />
        <div className="min-w-0">
          <h2 className="show text-[1.75rem] text-fg sm:text-[2.75rem]">{first ? `Hi ${first}, what's on your mind?` : "What's on your mind?"}</h2>
          <p className="mt-2 text-sm text-muted sm:text-base">{budget ? `Let's find something that fits your ${budget} budget.` : 'Tell me what you feel like eating.'}</p>
        </div>
      </div>

      {profile && (
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="Preferences Genie will respect">
          <li className="chip"><span className={`veg-dot ${profile.diet === 'nonveg' ? 'text-bad' : profile.diet === 'eggetarian' ? 'text-warn' : 'text-ok'}`} />{DIET_LABEL[profile.diet] ?? profile.diet}</li>
          <li className="chip"><Icon name="home" size={13} />{profile.city}</li>
          <li className="chip"><Icon name="wallet" size={13} />Default budget {budget}</li>
          {profile.allergens.map((a) => <li key={a} className="chip border-bad/30 text-bad/90"><Icon name="alert" size={13} />No {a.replace('_', ' ')}</li>)}
        </ul>
      )}

      {slot && slot.items.length > 0 && (
        <section className="mt-7" aria-label={`${slot.label} suggestions`}>
          <p className="eyebrow">{slot.label} picks for you</p>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
            {slot.items.map((s) => (
              <button key={s.dish_id} type="button" onClick={() => onPrompt(`I'd like ${s.dish_name} from ${s.restaurant_name}`)}
                className="surface group flex flex-col items-start p-3.5 text-left transition hover:-translate-y-0.5 hover:border-brand-400/40">
                <span className="line-clamp-2 text-sm font-semibold text-fg">{s.dish_name}</span>
                <span className="mt-0.5 line-clamp-1 text-xs text-subtle">{s.restaurant_name}</span>
                <span className="mt-3 flex w-full items-center justify-between text-xs">
                  <span className="font-semibold text-brand-300">₹{s.price_inr}</span>
                  <span className="flex items-center gap-1 text-muted"><Icon name="clock" size={13} />~{s.eta_minutes} min</span>
                </span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-subtle">Matched to your diet and allergy labels, open now.</p>
        </section>
      )}

      <div className="mt-7 flex flex-wrap gap-2">
        {plannerEnabled && (
          <button type="button" onClick={onPlan} className="btn btn-secondary h-10 rounded-full px-4 text-[13px]">
            <Icon name="plan" size={16} className="text-brand-300" />Group meal planner
          </button>
        )}
        {usualLabel && (
          <button type="button" onClick={onUsual} className="btn btn-secondary h-10 rounded-full px-4 text-[13px]">
            <Icon name="receipt" size={16} className="text-ok" />{usualLabel}
          </button>
        )}
        {starters.map((s) => (
          <button key={s} type="button" onClick={() => onPrompt(s)} className="chip chip-action h-10 px-4 text-[13px]">{s}</button>
        ))}
      </div>
    </div>
  );
}
