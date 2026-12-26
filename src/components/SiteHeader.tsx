/**
 * What: Site header rendered once in the root layout. Reads the session cookie on the server, so the
 *       first paint already shows the right controls (no Login/Sign up/Logout flicker).
 * Why: The old NavBar showed Login, Sign up and Logout together on every page.
 * Called by: src/app/layout.tsx.
 */
import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, getAuthFromSession } from '@/lib/auth';
import { getDb } from '@/db/client';
import { isEnabled } from '@/lib/flags';
import { HeaderNav, type HeaderUser } from './HeaderNav';

export async function currentUser(): Promise<HeaderUser | null> {
  try {
    const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;
    const auth = await getAuthFromSession(await getDb(), token);
    if (!auth) return null;
    return { name: auth.user.name, email: auth.user.email, city: auth.profile.city };
  } catch {
    return null; // header must never break a page; signed-out controls are the safe default
  }
}

export async function SiteHeader() {
  const user = await currentUser();
  return <HeaderNav user={user} plannerEnabled={isEnabled('planner')} />;
}
