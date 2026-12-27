'use client';

/**
 * What: The opening view of the chat: greeting, the profile Genie will respect, real time-of-day
 *       suggestions from GET /api/suggestions, and conversation starters.
 * Why: Replaces a plain paragraph with something useful on the first screen. Every dish shown comes
 *      from the server (diet- and allergen-safe for this profile); nothing is invented here.
 * Called by: MessageFeed (in place of the stored welcome message).
 */
import { useEffect, useState } from 'react';
import { DishPhoto, MovingMenu, type MenuItem } from './DishPhoto';
import Link from 'next/link';
import { Icon } from '../ui/Icon';

export interface ProfileSummary { name: string; diet: string; city: string; default_budget: number; allergens: string[] }
interface Suggestion { dish_id: string; dish_name: string; restaurant_name: string; price_inr: number; eta_minutes: number }

export function WelcomeState({ profile, onPrompt, onDish, usualLabel, onUsual }: {
  profile: ProfileSummary | null;
  onPrompt: (text: string) => void;
  /** Puts exactly this dish in the cart and asks Genie for the preview. */
  onDish: (dishId: string, dish: string, restaurant: string) => void;
  usualLabel: string | null;
  onUsual: () => void;
}) {
  const [slot, setSlot] = useState<{ label: string; items: Suggestion[]; menu: MenuItem[] } | null>(null);
  useEffect(() => {
    let live = true;
    void fetch('/api/suggestions').then(async (r) => {
      if (!r.ok || !live) return;
      const j = (await r.json()) as { label: string; suggestions: Suggestion[]; menu?: MenuItem[] };
      setSlot({ label: j.label, items: (j.suggestions ?? []).slice(0, 3), menu: j.menu ?? [] });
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
    <div className="mx-auto w-full max-w-3xl py-3 sm:py-6">
      <div>
        <div>
          <h2 className="show text-4xl text-rani sm:text-5xl">{first ? `Hi ${first}, what's on your mind?` : "What's on your mind?"}</h2>
          <p className="mt-3 text-base font-medium text-sky-300 sm:text-lg">{budget ? `Let's find something that fits your ${budget} budget.` : 'Tell me what you feel like eating.'}</p>
        </div>
      </div>

      {/* The height is held while the server checks what can be ordered, so nothing jumps. */}
      <div className="mt-6 min-h-[15.5rem] sm:min-h-[17.5rem]">
        {profile && slot && slot.menu.length > 0 && <MovingMenu diet={profile.diet} city={profile.city} menu={slot.menu} onPick={(d) => onDish(d.dish_id!, d.dish_name!, d.restaurant_name!)} />}
      </div>

      {slot && slot.items.length > 0 && (
        <section className="mt-8" aria-label={`${slot.label} suggestions`}>
          <h3 className="show text-2xl text-ok sm:text-3xl">{slot.label} picks for you</h3>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 max-sm:[&>:nth-child(3)]:col-span-2">
            {slot.items.map((s) => (
              <button key={s.dish_id} type="button" onClick={() => onDish(s.dish_id, s.dish_name, s.restaurant_name)}
                className="surface group overflow-hidden text-left transition duration-300 hover:-translate-y-1 hover:shadow-lift">
                <span className="relative block overflow-hidden">
                  <DishPhoto name={s.dish_name} className="aspect-[5/4] w-full transition-transform duration-700 group-hover:scale-110" />
                  <span className="absolute bottom-2.5 left-2.5 rounded-full bg-marigold px-3 py-1 text-base font-extrabold tabular-nums text-maroon">₹{s.price_inr}</span>
                </span>
                <span className="block p-3.5">
                <span className="line-clamp-2 text-base font-bold leading-snug text-fg">{s.dish_name}</span>
                <span className="mt-0.5 line-clamp-1 text-[13px] text-subtle">{s.restaurant_name}</span>
                <span className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold text-sky-300"><Icon name="clock" size={15} />about {s.eta_minutes} min</span>
                </span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-subtle">Matched to your diet and allergy labels, open now. Photos show the kind of dish, not the restaurant&apos;s own plate. <Link href="/credits" className="font-semibold underline underline-offset-2">Photo credits</Link></p>
        </section>
      )}

      <div className="mt-7 flex flex-wrap gap-2">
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
