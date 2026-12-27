'use client';

/**
 * What: /profile page for editing delivery address, city, diet, allergens, and budget.
 * Why: Persists profile guardrails consumed by both REST and /mcp.
 * Called by: Next.js App Router at /profile.
 */

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { FormError } from '@/components/auth/AuthShell';
import { AllergenPicker, DietPicker } from '@/components/auth/PreferencePickers';
import { Icon } from '@/components/ui/Icon';
import { useEffect, useState, type FormEvent } from 'react';
import { SERVED_CITIES } from '@/lib/cities';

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
  revoked_at: string | null;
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

  // Tokens only: re-reading the profile here would discard unsaved diet or allergy edits.
  async function loadTokens() {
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
      if (!pRes.ok) throw new Error(`HTTP ${pRes.status}`);
      const pJson = (await pRes.json()) as { profile: ProfileData };
      if (!active) return;
      setProfile(pJson.profile);
      setAllergensText((pJson.profile.allergens ?? []).join(', '));

      const tRes = await fetch('/api/tokens');
      if (tRes.ok && active) {
        const tJson = (await tRes.json()) as { tokens: TokenMeta[] };
        setTokens(tJson.tokens ?? []);
      }
    })().catch(() => {
      if (active) setError('Could not load your profile. Refresh the page to try again.');
    });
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
    } catch {
      setError('Could not reach the server, so your changes may not be saved. Try again.');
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
    await loadTokens();
  }

  if (!profile && error) {
    return <main id="main" className="mx-auto max-w-5xl px-4 py-10 sm:px-6"><FormError message={error} /></main>;
  }

  if (!profile) {
    return (
      <main id="main" className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-ink-800" />
        <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="surface h-96 animate-pulse" /><div className="surface h-64 animate-pulse" />
        </div>
        <span className="sr-only" role="status">Loading profile...</span>
      </main>
    );
  }

  return (
    <main id="main" className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Your profile</p>
      <h1 className="mt-2 font-display text-3xl font-bold text-fg">Preferences Genie respects</h1>
      <p className="mt-1.5 max-w-2xl text-sm text-muted">Changes apply immediately to the web chat, the REST API and every connected MCP assistant. The server enforces them on every add, preview and order.</p>

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className="surface p-6" aria-labelledby="pref-h">
          <h2 id="pref-h" className="sr-only">Dietary &amp; Delivery Profile</h2>
          <form onSubmit={onSave} className="flex flex-col gap-5 text-sm">
            <FormError message={error} />
            {statusMsg && (
              <p role="status" className="flex items-center gap-2 rounded-xl border border-ok/30 bg-ok/10 px-3 py-2.5 text-ok"><Icon name="check" size={16} />{statusMsg}</p>
            )}
            <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
              <label className="block"><span className="label">City</span>
                <select value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })} className="field">
                  {!SERVED_CITIES.includes(profile.city) && <option value={profile.city}>{profile.city} (not served)</option>}
                  {SERVED_CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="block"><span className="label">Delivery address</span>
                <input value={profile.address} autoComplete="street-address" onChange={(e) => setProfile({ ...profile, address: e.target.value })} className="field" />
              </label>
            </div>
            <DietPicker value={profile.diet} onChange={(d) => setProfile({ ...profile, diet: d })} />
            <AllergenPicker text={allergensText} onChange={setAllergensText} />
            <label className="block sm:max-w-xs"><span className="label">Default budget (₹)</span>
              <span className="relative block">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted">₹</span>
                <input type="number" min={50} value={profile.default_budget} onChange={(e) => setProfile({ ...profile, default_budget: Number(e.target.value) })} className="field pl-7" />
              </span>
              <span className="mt-1 block text-[11px] text-subtle">A guide: Genie warns when a preview goes over it. A cap you state in chat is a hard limit.</span>
            </label>
            <div className="flex items-center gap-3 border-t border-white/[0.06] pt-5">
              <button type="submit" disabled={saving} className="btn btn-primary h-11 px-5">{saving ? 'Saving...' : 'Save profile'}</button>
              <span className="text-xs text-subtle">Saved to your account, not this browser.</span>
            </div>
          </form>
        </section>

        <section className="surface p-6" aria-labelledby="tok-h">
          <h2 id="tok-h" className="flex items-center gap-2 text-lg font-bold text-fg"><Icon name="key" size={18} className="text-brand-300" />MCP Bearer Tokens</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Connect Claude, Cursor or MCP Inspector to <code className="text-brand-200">/mcp</code> as you. See <Link href="/connect" className="font-semibold text-brand-300 hover:underline">the connection guide</Link>.</p>
          <button type="button" onClick={mintToken} className="btn btn-secondary mt-4 h-10 w-full">
            <Icon name="plus" size={16} className="text-brand-300" />Mint new MCP token
          </button>
          {mintedToken && (
            <div className="mt-4 rounded-xl border border-ok/30 bg-ok/[0.07] p-3 text-xs">
              <p className="font-semibold text-ok">Copy now (shown only once):</p>
              <div className="mt-1.5 flex items-start gap-2">
                <code className="block min-w-0 flex-1 break-all rounded-lg bg-ink-950 p-2 text-emerald-100">{mintedToken}</code>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(mintedToken)} aria-label="Copy token" className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-ink-800 text-muted hover:text-fg"><Icon name="copy" size={15} /></button>
              </div>
            </div>
          )}
          <ul className="mt-5 flex flex-col gap-2 text-xs">
            {tokens.length === 0 ? (
              <li className="rounded-xl bg-white/[0.03] px-3 py-3 text-center text-subtle">No tokens minted yet.</li>
            ) : (
              tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2.5 ring-1 ring-white/[0.05]">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-fg">{t.label}</div>
                    <code className="text-subtle">{t.token_prefix}…</code>
                  </div>
                  <span className={`chip ${!t.revoked_at && t.last_used_at ? 'border-ok/30 text-ok' : ''}`}>{t.revoked_at ? 'revoked' : t.last_used_at ? 'used' : 'unused'}</span>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>
    </main>
  );
}
