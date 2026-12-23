'use client';

/**
 * What: /login email+password sign-in page.
 * Why: Authenticates users via POST /api/auth/login and redirects to /chat.
 * Called by: Next.js App Router at /login.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { NavBar } from '@/components/NavBar';
import { safeNextPath } from '@/lib/safe-next';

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
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto max-w-md px-4 py-14">
        <h1 className="text-2xl font-bold text-white">Log in</h1>
        <p className="mt-1 text-sm text-slate-400">
          Sign in to order with Genie and manage your dietary profile.
        </p>

        <form
          onSubmit={onSubmit}
          className="mt-6 flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-6"
        >
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-sm text-red-200">
              {error}
            </div>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-300">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-300">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
          >
            {loading ? 'Signing in...' : 'Log in'}
          </button>
          <p className="text-center text-xs text-slate-400">
            New here?{' '}
            <Link href="/signup" className="text-amber-300 hover:underline">
              Create an account
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
}
