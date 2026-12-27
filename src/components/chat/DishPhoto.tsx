'use client';

/**
 * What: Dish photos used across the chat: a single photo, the strip under Genie's replies, and the
 *       moving menu on the opening screen.
 * Why: One place decides which photo a dish gets and what shows when there is none.
 * Called by: WelcomeState, MessageFeed, ChatSidebars, PlanCard.
 */
import { Icon } from '../ui/Icon';
import { DISH_PHOTOS, photoFor, pricedDishes } from './dish-photos';

export function DishPhoto({ name, className = '' }: { name: string; className?: string }) {
  const photo = photoFor(name);
  if (!photo) return <span className={`flex items-center justify-center bg-ink-700 text-brand-300 ${className}`} aria-hidden="true"><Icon name="chef" size={20} /></span>;
  // eslint-disable-next-line @next/next/no-img-element -- small local WebP files, already sized
  return <img src={`/dishes/${photo.slug}.webp`} alt="" width={400} height={400} loading="lazy" decoding="async" className={`object-cover ${className}`} />;
}

export function ReplyDishes({ text }: { text: string }) {
  const dishes = pricedDishes(text);
  if (!dishes.length) return null;
  return (
    <ul className="mt-2.5 flex gap-3 overflow-x-auto pb-2 scroll-thin" aria-label="Photos of these dishes">
      {dishes.map((d, i) => (
        <li key={d.name} className="plate-in w-36 flex-none overflow-hidden rounded-2xl bg-ink-900 shadow-[0_10px_20px_-12px_rgba(120,40,0,0.55)] sm:w-44" style={{ animationDelay: `${i * 80}ms` }}>
          <div className="relative overflow-hidden">
            <DishPhoto name={d.name} className="drift aspect-[4/3] w-full" />
            <span className="absolute bottom-2 right-2 rounded-full bg-marigold px-2.5 py-1 text-sm font-extrabold tabular-nums text-maroon">₹{d.price.toLocaleString('en-IN')}</span>
          </div>
          <p className="px-3 py-2.5 text-sm font-bold leading-snug text-fg">{d.name}</p>
        </li>
      ))}
    </ul>
  );
}

/** Two rows of dishes sliding past. Only dishes that suit the profile's diet are shown. */
export function MovingMenu({ diet, onPick }: { diet: string; onPick: (dish: string) => void }) {
  const suits = DISH_PHOTOS.filter((p) => p.type === 'veg' || (diet === 'nonveg') || (diet === 'eggetarian' && p.type === 'egg'))
    .filter((p) => diet !== 'jain' || !/aloo|pav|vada|dabeli|chole|manchurian|thali/i.test(p.dish));
  const rows = [suits.filter((_, i) => i % 2 === 0), suits.filter((_, i) => i % 2 === 1)];
  return (
    <div className="moving-menu -mx-3 space-y-3 overflow-hidden py-1 sm:-mx-5" role="group" aria-label="Pick a dish to ask about">
      {rows.map((row, r) => (
        <div key={r} className="flex w-max gap-3" style={{ animationDuration: `${row.length * 5}s`, animationDirection: r ? 'reverse' : 'normal' }}>
          {[...row, ...row].map((p, i) => (
            <button key={i} type="button" onClick={() => onPick(p.dish)} aria-hidden={i >= row.length || undefined} tabIndex={i >= row.length ? -1 : 0}
              className="group relative h-28 w-28 flex-none overflow-hidden rounded-3xl sm:h-32 sm:w-32">
              <DishPhoto name={p.dish} className="h-full w-full transition-transform duration-500 group-hover:scale-110" />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-maroon/95 to-transparent px-2.5 pb-2 pt-7 text-left text-[13px] font-bold leading-tight text-[#fff8f1]">{p.dish}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A pan tossing vegetables: shown only while a request is really in flight. */
export function Cooking() {
  return (
    <svg viewBox="0 0 96 64" className="cooking h-14 w-20 flex-none" aria-hidden="true">
      <g className="toss"><circle cx="34" cy="30" r="5" fill="#e23d28" /></g>
      <g className="toss" style={{ animationDelay: '-.25s' }}><path d="M46 24q8 1 9 9-9 0-9-9z" fill="#2f9e44" /></g>
      <g className="toss" style={{ animationDelay: '-.5s' }}><rect x="24" y="25" width="9" height="8" rx="2" fill="#ffb420" /></g>
      <g className="toss" style={{ animationDelay: '-.7s' }}><circle cx="56" cy="31" r="4" fill="none" stroke="#a83a8f" strokeWidth="3" /></g>
      <g className="pan"><path d="M14 38h56c0 12-9 18-28 18s-28-6-28-18z" fill="#3a0a1e" /><path d="M69 42l22-8" stroke="#3a0a1e" strokeWidth="6" strokeLinecap="round" /></g>
    </svg>
  );
}

const BITS = Array.from({ length: 44 }, (_, i) => ({ left: (i * 37) % 100, delay: (i % 11) * 70, spin: (i * 53) % 360, colour: ['#c4124f', '#ffb420', '#1f9e55', '#7a2bd0', '#ff6a1f'][i % 5] }));
/** One burst when an order is really placed. */
export function Confetti() {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
      {BITS.map((b, i) => <span key={i} className="confetti" style={{ left: `${b.left}%`, animationDelay: `${b.delay}ms`, background: b.colour, width: 7 + (b.spin % 7) }} />)}
    </div>
  );
}
