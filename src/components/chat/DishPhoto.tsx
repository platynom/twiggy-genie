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

export interface MenuItem { dish: string; from_inr: number | null; dish_id: string | null; dish_name: string | null; restaurant_name: string | null; reason: 'closed_or_sold_out' | 'not_for_profile' | null }

/**
 * Two rows of dishes sliding past, checked by the server against this user's city, diet and allergies.
 * A dish that can be ordered now shows its lowest price and opens in the chat; any other is dimmed and
 * says why. Dishes outside the profile's diet are left out.
 */
export function MovingMenu({ diet, city, menu, onPick }: { diet: string; city: string; menu: MenuItem[]; onPick: (item: MenuItem) => void }) {
  const status = new Map(menu.map((m) => [m.dish.toLowerCase(), m]));
  const note = (dish: string) => {
    const s = status.get(dish.toLowerCase());
    if (!s) return `Not available in ${city}`;
    if (s.from_inr !== null) return null;
    return s.reason === 'not_for_profile' ? 'Doesn’t suit your diet or allergies' : 'Not available right now';
  };
  const suits = DISH_PHOTOS.filter((p) => p.type === 'veg' || (diet === 'nonveg') || (diet === 'eggetarian' && p.type === 'egg'))
    .filter((p) => diet !== 'jain' || !/aloo|pav|vada|dabeli|chole|manchurian|thali/i.test(p.dish));
  const ordered = [...suits.filter((p) => !note(p.dish)), ...suits.filter((p) => note(p.dish))];
  const rows = [ordered.filter((_, i) => i % 2 === 0), ordered.filter((_, i) => i % 2 === 1)];
  return (
    <div className="moving-menu -mx-3 space-y-3 overflow-hidden py-1 sm:-mx-5" role="group" aria-label="Pick a dish to ask about">
      {rows.map((row, r) => (
        <div key={r} className="flex w-max gap-3" style={{ animationDuration: `${row.length * 5}s`, animationDirection: r ? 'reverse' : 'normal' }}>
          {[...row, ...row].map((p, i) => {
            const why = note(p.dish);
            const item = status.get(p.dish.toLowerCase());
            const price = item?.from_inr;
            return (
              <button key={i} type="button" onClick={() => { if (!why && item) onPick(item); }} aria-disabled={why ? true : undefined}
                aria-label={why ? `${p.dish}: ${why}` : `${p.dish}, ₹${price} at ${item?.restaurant_name}`} title={why ? `${p.dish}: ${why}` : `${item?.dish_name} at ${item?.restaurant_name}, ₹${price}`}
                aria-hidden={i >= row.length || undefined} tabIndex={i >= row.length ? -1 : 0}
                className={`group relative h-28 w-28 flex-none overflow-hidden rounded-3xl sm:h-32 sm:w-32 ${why ? 'cursor-not-allowed' : ''}`}>
                <DishPhoto name={p.dish} className={`h-full w-full transition duration-500 ${why ? 'opacity-55 grayscale' : 'group-hover:scale-110'}`} />
                {price ? <span className="absolute right-2 top-2 rounded-full bg-marigold px-2 py-0.5 text-xs font-extrabold tabular-nums text-maroon">₹{price}</span> : null}
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-maroon/95 to-transparent px-2.5 pb-2 pt-7 text-left text-[13px] font-bold leading-tight text-[#fff8f1]">{p.dish}</span>
                {why && <span className="absolute inset-0 flex items-center justify-center bg-maroon/90 p-3 text-center text-[13px] font-semibold leading-snug text-[#fff8f1] opacity-0 transition-opacity group-hover:opacity-100 group-focus:opacity-100">{why}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Dishes the server says can be ordered now; a tap puts that exact dish in the cart and shows a preview. */
export function DishTiles({ dishes, onDish }: { dishes: MenuItem[]; onDish: (dishId: string, dish: string, restaurant: string) => void }) {
  return (
    <ul className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Dishes you can order now">
      {dishes.map((d, i) => (
        <li key={d.dish} className="plate-in" style={{ animationDelay: `${i * 70}ms` }}>
          <button type="button" onClick={() => onDish(d.dish_id!, d.dish_name!, d.restaurant_name!)}
            className="group h-full w-full overflow-hidden rounded-2xl bg-ink-900 text-left shadow-[0_10px_20px_-12px_rgba(120,40,0,0.55)] transition hover:-translate-y-0.5">
            <span className="relative block overflow-hidden">
              <DishPhoto name={d.dish} className="aspect-[4/3] w-full transition-transform duration-500 group-hover:scale-110" />
              <span className="absolute bottom-2 right-2 rounded-full bg-marigold px-2.5 py-1 text-sm font-extrabold tabular-nums text-maroon">₹{d.from_inr}</span>
            </span>
            <span className="block px-3 pt-2.5 text-sm font-bold leading-snug text-fg">{d.dish_name}</span>
            <span className="block px-3 pb-2.5 text-xs text-subtle">{d.restaurant_name}</span>
          </button>
        </li>
      ))}
    </ul>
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
