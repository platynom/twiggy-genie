'use client';

/**
 * What: The home page's conversational input and example requests.
 * Why: Typing here opens the real chat with the request. Signed-out visitors go through log in;
 *      the request waits in sessionStorage (this tab only, src/lib/pending-intent.ts) and /chat sends it after sign-in.
 *      Sending a request never places an order: checkout always needs a preview and confirmation.
 * Called by: src/app/page.tsx.
 */
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Icon } from '../ui/Icon';
import { savePendingIntent } from '@/lib/pending-intent';


const EXAMPLES = [
  'Vegetarian dinner under ₹400',
  'Something spicy without peanuts',
  'Plan dinner for four under ₹1,600',
  'Find a Jain-friendly meal',
  'Something quick and affordable',
];

export function HeroComposer({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const [text, setText] = useState('');

  function go(prompt: string) {
    const q = prompt.trim();
    if (!q) return;
    // The visitor's own typed request is kept as a typed intent and sent once by /chat.
    savePendingIntent({ kind: 'prompt', text: q });
    router.push(signedIn ? '/chat' : '/login?next=/chat');
  }

  function onSubmit(e: FormEvent) { e.preventDefault(); go(text); }

  return (
    <div className="w-full">
      <form onSubmit={onSubmit} className="group relative flex items-center gap-2 rounded-2xl border border-white/10 bg-ink-900/90 p-2 shadow-[0_20px_60px_-25px_rgba(255,138,31,0.45)] transition focus-within:border-brand-400/70">
        <Icon name="sparkle" size={20} className="ml-2 text-brand-400" />
        <label htmlFor="hero-ask" className="sr-only">What are you craving?</label>
        <input id="hero-ask" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
          placeholder="What are you craving tonight?"
          className="min-w-0 flex-1 bg-transparent px-1 py-2.5 text-[15px] text-fg outline-none placeholder:text-subtle" />
        <button type="submit" className="btn btn-primary h-11 rounded-xl px-4" aria-label="Ask Genie">
          <span className="hidden sm:inline">Ask Genie</span>
          <Icon name="arrow" size={18} />
        </button>
      </form>
      <div className="mt-4 flex flex-wrap gap-2" aria-label="Example requests">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" onClick={() => go(ex)} className="chip chip-action py-1.5 text-[13px]">
            {ex}
          </button>
        ))}
      </div>
      {!signedIn && <p className="mt-3 text-xs text-subtle">You&apos;ll be asked to log in first; your request is kept for this tab only.</p>}
    </div>
  );
}
