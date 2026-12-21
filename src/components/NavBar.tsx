'use client';

/**
 * What: Top navigation bar linking Home, Chat, Connect, Profile, and Log out.
 * Why: Provides consistent navigation across all authenticated and public views.
 * Called by: All App Router pages.
 */

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

export function NavBar() {
  const pathname = usePathname();
  const router = useRouter();

  const linkClass = (href: string) =>
    `rounded-md px-1.5 py-1.5 text-xs sm:px-3 sm:text-sm font-medium transition ${
      pathname === href
        ? 'bg-amber-500/20 text-amber-300'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:min-h-14">
        <Link href="/" className="flex items-center gap-2 font-bold text-white">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500 text-xs font-black text-slate-950">
            TG
          </span>
          <span>Twiggy Genie</span>
        </Link>
        <nav className="flex min-w-0 flex-wrap items-center gap-1">
          <Link href="/chat" className={linkClass('/chat')}>
            Chat
          </Link>
          <Link href="/connect" className={linkClass('/connect')}>
            Connect
          </Link>
          <Link href="/profile" className={linkClass('/profile')}>
            Profile
          </Link>
          <Link href="/login" className={linkClass('/login')}>
            Login
          </Link>
          <Link href="/signup" className={linkClass('/signup')}>
            Sign up
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="sm:ml-2 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            Logout
          </button>
        </nav>
      </div>
    </header>
  );
}
