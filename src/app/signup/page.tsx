'use client';

/**
 * What: /signup registration page capturing account credentials and dietary profile.
 * Why: Creates an isolated user + profile via POST /api/auth/signup.
 * Called by: Next.js App Router at /signup.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { SERVED_CITIES } from '@/lib/cities';
import { nextQuery, safeNextPath } from '@/lib/safe-next';
import { AuthShell, FormError, PasswordField } from '@/components/auth/AuthShell';
import { AllergenPicker, DietPicker } from '@/components/auth/PreferencePickers';

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [allergensText, setAllergensText] = useState('');
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const allergens = allergensText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          password,
          city,
          address,
          diet,
          allergens,
          default_budget: Number(budget),
        }),
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(data.message ?? 'Signup failed');
        return;
      }
      router.push(safeNextPath(window.location.search));
      router.refresh();
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell title="Create your account" subtitle="Tell us how you eat once. Genie and every connected assistant will respect it.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className="label">Name</span>
            <input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="field" />
          </label>
          <label className="block"><span className="label">City</span>
            <select value={city} onChange={(e) => setCity(e.target.value)} className="field">
              {SERVED_CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <label className="block"><span className="label">Email</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field" />
        </label>
        <PasswordField label="Password (min 8 chars)" value={password} onChange={setPassword} autoComplete="new-password" minLength={8} />
        <label className="block"><span className="label">Delivery address</span>
          <input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" placeholder="12th Main, Indiranagar" className="field" />
        </label>
        <DietPicker value={diet} onChange={setDiet} />
        <AllergenPicker text={allergensText} onChange={setAllergensText} />
        <label className="block"><span className="label">Default budget (₹)</span>
          <input type="number" min={50} required value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="field" />
          <span className="mt-1 block text-[11px] text-subtle">A guide Genie warns you about. Say &ldquo;under ₹400&rdquo; in chat for a hard limit.</span>
        </label>
        <button type="submit" disabled={loading} className="btn btn-primary mt-1 h-11 w-full">
          {loading ? 'Creating account...' : 'Sign up'}
        </button>
        <p className="text-center text-sm text-muted">
          Already have an account?{' '}
          <Link href="/login"
            // Switching between log in and sign up keeps the (validated) destination.
            onClick={(e) => { e.preventDefault(); router.push(`/login${nextQuery(window.location.search)}`); }}
            className="font-semibold text-brand-300 hover:underline">Log in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
