'use client';

/**
 * What: /profile page for editing delivery address, city, diet, allergens, and budget.
 * Why: Persists profile guardrails consumed by both REST and /mcp.
 * Called by: Next.js App Router at /profile.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { NavBar } from '@/components/NavBar';

interface ProfileData {
  address: string;
  city: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  default_budget: number;
}

interface TokenMeta {
  id: string;
  label: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [allergensText, setAllergensText] = useState('');
  const [tokens, setTokens] = useState<TokenMeta[]>([]);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function loadAll() {
    const pRes = await fetch('/api/profile');
    if (pRes.status === 401) {
      router.push('/login');
      return;
    }
    const pJson = (await pRes.json()) as { profile: ProfileData };
    setProfile(pJson.profile);
    setAllergensText((pJson.profile.allergens ?? []).join(', '));

    const tRes = await fetch('/api/tokens');
    if (tRes.ok) {
      const tJson = (await tRes.json()) as { tokens: TokenMeta[] };
      setTokens(tJson.tokens ?? []);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      const pRes = await fetch('/api/profile');
      if (!active) return;
      if (pRes.status === 401) {
        router.push('/login');
        return;
      }
      const pJson = (await pRes.json()) as { profile: ProfileData };
      if (!active) return;
      setProfile(pJson.profile);
      setAllergensText((pJson.profile.allergens ?? []).join(', '));

      const tRes = await fetch('/api/tokens');
      if (tRes.ok && active) {
        const tJson = (await tRes.json()) as { tokens: TokenMeta[] };
        setTokens(tJson.tokens ?? []);
      }
    })();
    return () => {
      active = false;
    };
  }, [router]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: profile.address,
          city: profile.city,
          diet: profile.diet,
          allergens: allergensText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          default_budget: Number(profile.default_budget),
        }),
      });
      const data = (await res.json()) as { profile?: ProfileData; message?: string };
      if (!res.ok) {
        setError(data.message ?? 'Could not save profile');
        return;
      }
      if (data.profile) {
        setProfile(data.profile);
        setAllergensText(data.profile.allergens.join(', '));
      }
      setStatusMsg('Profile saved.');
    } finally {
      setSaving(false);
    }
  }

  async function mintToken() {
    setError(null);
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'mcp-client' }),
    });
    const data = (await res.json()) as { token?: string; message?: string };
    if (!res.ok) {
      setError(data.message ?? 'Failed to create token');
      return;
    }
    setMintedToken(data.token ?? null);
    await loadAll();
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <NavBar />
        <main className="mx-auto max-w-3xl px-4 py-12 text-sm text-slate-400">
          Loading profile...
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto grid max-w-4xl gap-8 px-4 py-10 md:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h1 className="text-xl font-bold text-white">Dietary &amp; Delivery Profile</h1>
          <p className="mt-1 text-xs text-slate-400">
            Changes immediately apply to REST, MCP, and Genie guardrails.
          </p>

          <form onSubmit={onSave} className="mt-5 flex flex-col gap-4 text-sm">
            {error && (
              <div className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-red-200">
                {error}
              </div>
            )}
            {statusMsg && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-emerald-200">
                {statusMsg}
              </div>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">City</span>
              <input
                value={profile.city}
                onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">Address</span>
              <input
                value={profile.address}
                onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-slate-300">Diet</span>
                <select
                  value={profile.diet}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      diet: e.target.value as ProfileData['diet'],
                    })
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
                >
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-slate-300">Budget (₹)</span>
                <input
                  type="number"
                  min={50}
                  value={profile.default_budget}
                  onChange={(e) =>
                    setProfile({ ...profile, default_budget: Number(e.target.value) })
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">Allergens (comma-separated)</span>
              <input
                value={allergensText}
                onChange={(e) => setAllergensText(e.target.value)}
                placeholder="peanut, tree_nuts, dairy"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save profile'}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="text-xl font-bold text-white">MCP Bearer Tokens</h2>
          <p className="mt-1 text-xs text-slate-400">
            Use these tokens to connect Claude, Cursor, or MCP Inspector to <code>/mcp</code>.
          </p>
          <button
            type="button"
            onClick={mintToken}
            className="mt-4 rounded-lg border border-amber-500/50 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25"
          >
            + Mint new MCP token
          </button>

          {mintedToken && (
            <div className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-950/40 p-3 text-xs">
              <p className="font-semibold text-emerald-300">
                Copy now (shown only once):
              </p>
              <code className="mt-1 block break-all rounded bg-slate-950 p-2 text-emerald-200">
                {mintedToken}
              </code>
            </div>
          )}

          <ul className="mt-5 flex flex-col gap-2 text-xs">
            {tokens.length === 0 ? (
              <li className="text-slate-500">No tokens minted yet.</li>
            ) : (
              tokens.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2"
                >
                  <div>
                    <div className="font-medium text-slate-200">{t.label}</div>
                    <code className="text-slate-400">{t.token_prefix}…</code>
                  </div>
                  <span className="text-slate-500">
                    {t.last_used_at ? 'used' : 'unused'}
                  </span>
                </li>
              ))
            )}
          </ul>
        </section>
      </main>
    </div>
  );
}
