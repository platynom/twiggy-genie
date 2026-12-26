'use client';

/**
 * What: Invite landing page: hand the #fragment secret to the server, then an explicit Join form.
 * Why: The secret never travels in a URL the server sees, is removed from the address bar at once,
 *      and survives login via an httpOnly cookie. Opening the link joins nobody.
 * Called by: invite links (/groups/join#t=...).
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavBar } from '@/components/NavBar';

interface Summary { group_id: string; host_alias: string; city: string; restaurant_name: string | null; planned_portions: number; joined_count: number; cap_inr: number | null; status: string }

export default function JoinGroupPage() {
  const router = useRouter();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [alias, setAlias] = useState('');
  const [consent, setConsent] = useState(false);
  const [extraDiet, setExtraDiet] = useState('');
  const [extraAllergens, setExtraAllergens] = useState('');
  const [joining, setJoining] = useState(false);
  // One hold request per page load, shared by every effect run (StrictMode runs effects twice).
  const holdRef = useRef<Promise<string | null> | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      holdRef.current ??= (async () => {
        const token = new URLSearchParams(window.location.hash.slice(1)).get('t');
        if (!token) return null;
        window.history.replaceState(null, '', '/groups/join'); // keep the secret out of the address bar
        const held = await fetch('/api/groups/invites/hold', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
        if (held.ok) return null;
        const b = (await held.json().catch(() => ({}))) as { message?: string };
        return b.message ?? 'This invite link is invalid.';
      })();
      const holdError = await holdRef.current;
      if (holdError) {
        if (active) { setError(holdError); setLoading(false); }
        return;
      }
      const res = await fetch('/api/groups/invites/pending');
      const body = (await res.json().catch(() => ({}))) as { invite?: Summary | null; signed_in?: boolean; message?: string };
      if (!active) return;
      if (!res.ok) setError(body.message ?? 'This invite link is invalid.');
      else if (!body.invite) setError('No invite is waiting in this browser. Open the invite link again.');
      else setSummary(body.invite);
      setSignedIn(Boolean(body.signed_in));
      setLoading(false);
    })();
    return () => { active = false; };
  }, []);

  async function join(e: FormEvent) {
    e.preventDefault();
    setJoining(true); setError(null);
    try {
      const res = await fetch('/api/groups/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alias, use_profile_restrictions: consent, extra_diet: extraDiet || null,
          extra_allergens: extraAllergens.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
        }),
      });
      const body = (await res.json()) as { group_id?: string; message?: string; next_step?: string };
      if (!res.ok || !body.group_id) throw new Error([body.message, body.next_step].filter(Boolean).join(' '));
      router.push(`/groups/${body.group_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setJoining(false); }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto max-w-lg px-4 py-8 text-sm">
        <h1 className="text-lg font-semibold text-white">Join a group order</h1>
        {loading && <p className="mt-3 text-slate-400">Checking the invite…</p>}
        {error && <p role="alert" className="mt-3 rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-red-200">{error}</p>}
        {summary && (
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p><span className="font-semibold text-white">{summary.host_alias}</span> invited you to a group order in {summary.city}
              {summary.restaurant_name ? <> from <span className="font-semibold text-white">{summary.restaurant_name}</span></> : null}.</p>
            <p className="mt-1 text-slate-400">{summary.joined_count} joined of {summary.planned_portions} planned{summary.cap_inr !== null ? ` · shared budget ₹${summary.cap_inr}` : ''}. Everyone shares one restaurant, and every dish must suit every diner.</p>
            <p className="mt-1 text-slate-400">Only the host can put the meal in their cart and place the order. Nobody else sees your address, email or what your restrictions are.</p>
            {!signedIn ? (
              <p className="mt-3">
                <Link href="/login?next=/groups/join" className="font-semibold text-amber-300 hover:underline">Log in</Link> or{' '}
                <Link href="/signup?next=/groups/join" className="font-semibold text-amber-300 hover:underline">sign up</Link> to join. This invite stays waiting in this browser for 30 minutes.
              </p>
            ) : (
              <form onSubmit={join} className="mt-3 space-y-2">
                <label className="flex flex-col gap-1">Display name for this group
                  <input required maxLength={24} value={alias} onChange={(e) => setAlias(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white" />
                </label>
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                  <span>Use my saved diet and allergies for this meal. Others only see that I have restrictions, not what they are.</span>
                </label>
                <details>
                  <summary className="cursor-pointer text-slate-300">Stricter for this meal only (optional)</summary>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">Diet
                      <select value={extraDiet} onChange={(e) => setExtraDiet(e.target.value)} className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white">
                        <option value="">As my profile</option><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">Also avoid
                      <input value={extraAllergens} onChange={(e) => setExtraAllergens(e.target.value)} placeholder="dairy, gluten" className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-white" />
                    </label>
                  </div>
                </details>
                <button type="submit" disabled={joining || !consent || !alias.trim()} className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60">
                  {joining ? 'Joining…' : 'Join group'}
                </button>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
