'use client';

/**
 * What: Interactive part of the header: active links, compact mobile layout and the account menu.
 * Why: Signed-in users see their name and an account menu with Log out; signed-out users see
 *      Log in / Sign up. Nothing else changes about authentication (same /api/auth/logout call).
 * Called by: SiteHeader.
 */
import { clearPendingIntent, OPEN_PLANNER_EVENT } from '@/lib/pending-intent';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BrandMark, Wordmark } from './brand/Brand';
import { Icon, type IconName } from './ui/Icon';

export interface HeaderUser { name: string; email: string; city: string }

export function HeaderNav({ user, plannerEnabled }: { user: HeaderUser | null; plannerEnabled: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  async function logout() {
    clearPendingIntent(); // a home-page choice never carries over to whoever signs in next
    await fetch('/api/auth/logout', { method: 'POST' });
    setOpen(false);
    router.push('/login');
    router.refresh();
  }

  const links: Array<{ href: string; label: string; icon: IconName; show: boolean }> = [
    { href: '/chat', label: 'Ask Genie', icon: 'sparkle', show: true },
    { href: '/chat?plan=1', label: 'Meal planner', icon: 'plan', show: plannerEnabled && !!user },
    { href: '/connect', label: 'Connect', icon: 'plug', show: true },
  ];
  const active = (href: string) => (href.includes('?') ? false : pathname === href);
  const initials = user?.name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase() ?? '';

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:px-5">
        <Link href="/" className="mr-1 flex items-center gap-2 rounded-lg" aria-label="Twiggy Genie home">
          <BrandMark size={30} />
          <Wordmark className="hidden min-[400px]:inline" />
        </Link>
        <nav aria-label="Main" className="ml-auto flex items-center gap-0.5 sm:ml-6 sm:mr-auto">
          {links.filter((l) => l.show).map((l) => (
            <Link key={l.href} href={l.href}
              onClick={(e) => {
                // The chat page reads ?plan=1 once, on load. Already there: ask it to open the planner.
                // Ctrl/Cmd/Shift-click still opens a new tab, which does load the page.
                if (l.icon !== 'plan' || pathname !== '/chat' || e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                window.dispatchEvent(new Event(OPEN_PLANNER_EVENT));
              }}
              aria-label={l.label} title={l.label}
              aria-current={active(l.href) ? 'page' : undefined}
              className={`flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors ${
                active(l.href) ? 'bg-white/[0.06] text-fg' : 'text-muted hover:bg-white/[0.04] hover:text-fg'}`}>
              <Icon name={l.icon} size={17} className={active(l.href) ? 'text-brand-400' : ''} />
              <span className="hidden md:inline">{l.label}</span>
            </Link>
          ))}
        </nav>
        {user ? (
          <div className="relative" ref={menuRef}>
            <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}
              aria-label={`Account menu for ${user.name}`}
              className="flex h-10 items-center gap-2 rounded-full border border-white/[0.08] bg-ink-850 py-1 pl-1 pr-2.5 text-sm text-fg hover:border-brand-400/50">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-xs font-bold text-(--on-brand)">{initials}</span>
              <span className="hidden max-w-[9rem] truncate lg:inline">{user.name}</span>
              <Icon name="chevron-down" size={14} className="text-muted" />
            </button>
            {open && (
              <div role="menu" className="surface-raised absolute right-0 mt-2 w-60 overflow-hidden p-1.5 animate-pop">
                <div className="px-3 py-2.5">
                  <p className="truncate text-sm font-semibold text-fg">{user.name}</p>
                  <p className="truncate text-xs text-subtle">{user.email}</p>
                </div>
                <div className="my-1 h-px bg-white/[0.06]" />
                <Link role="menuitem" href="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-white/[0.05] hover:text-fg">
                  <Icon name="user" size={16} /> Profile & preferences
                </Link>
                <Link role="menuitem" href="/connect" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-white/[0.05] hover:text-fg">
                  <Icon name="key" size={16} /> Access tokens
                </Link>
                <button role="menuitem" type="button" onClick={() => void logout()} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-muted hover:bg-white/[0.05] hover:text-fg">
                  <Icon name="logout" size={16} /> Log out
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Link href="/login" className="btn btn-ghost h-10 px-3">Log in</Link>
            <Link href="/signup" className="btn btn-primary h-10 px-3.5">Sign up</Link>
          </div>
        )}
      </div>
    </header>
  );
}
