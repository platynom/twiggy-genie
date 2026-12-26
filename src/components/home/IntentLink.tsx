'use client';

/**
 * What: A home-page link (cuisine card, "Plan a meal") that keeps the visitor's choice across sign-up.
 * Why: Signed-in visitors go straight to the chat (?cuisine= is validated there; ?plan=1 opens the
 *      planner). Signed-out visitors go to sign-up, and the choice waits in this tab's sessionStorage
 *      as a typed intent that /chat uses once. Without JavaScript the link still reaches sign-up.
 * Called by: src/app/page.tsx.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { savePendingIntent, type PendingIntent } from '@/lib/pending-intent';

export function intentHref(intent: PendingIntent): string {
  if (intent.kind === 'cuisine') return `/chat?cuisine=${encodeURIComponent(intent.cuisine)}`;
  if (intent.kind === 'plan') return '/chat?plan=1';
  return '/chat';
}

export function IntentLink({ intent, signedIn, className, children }: { intent: PendingIntent; signedIn: boolean; className?: string; children: ReactNode }) {
  if (signedIn) return <Link href={intentHref(intent)} className={className}>{children}</Link>;
  return (
    <Link href="/signup?next=/chat" className={className} onClick={() => savePendingIntent(intent)}>
      {children}
    </Link>
  );
}
