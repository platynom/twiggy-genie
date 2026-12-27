'use client';

/**
 * What: /login email+password sign-in page.
 * Why: Authenticates users via POST /api/auth/login and redirects to /chat.
 * Called by: Next.js App Router at /login.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { nextQuery, safeNextPath } from '@/lib/safe-next';
import { AuthShell, FormError, PasswordField } from '@/components/auth/AuthShell';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(data.message ?? 'Login failed');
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
    <AuthShell title="Welcome back" subtitle="Log in to order with Genie and manage your food preferences.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={error} />
        <label className="block">
          <span className="label">Email</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field" />
        </label>
        <PasswordField value={password} onChange={setPassword} autoComplete="current-password" />
        <button type="submit" disabled={loading} className="btn btn-primary mt-1 h-11 w-full">
          {loading ? 'Signing in...' : 'Log in'}
        </button>
        <p className="text-center text-sm text-muted">
          New here?{' '}
          <Link href="/signup"
            // Switching between log in and sign up keeps the (validated) destination.
            onClick={(e) => { e.preventDefault(); router.push(`/signup${nextQuery(window.location.search)}`); }}
            className="font-semibold text-brand-300 hover:underline">Create an account</Link>
        </p>
      </form>
    </AuthShell>
  );
}
