/**
 * What: GET /api/groups/invites/pending — the held invite's minimal summary (or null).
 * Why: After login the join page shows what the guest is joining before an explicit Join click.
 * Called by: src/app/groups/join/page.tsx.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { inspectInvite } from '@/domain/groups';
import { INVITE_COOKIE } from '@/lib/invite-cookie';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const token = req.cookies.get(INVITE_COOKIE)?.value;
  const signedIn = Boolean(await requireAuth(req).catch(() => null));
  if (!token) return NextResponse.json({ invite: null, signed_in: signedIn }, { headers: { 'Cache-Control': 'private, no-store' } });
  try {
    return NextResponse.json({ invite: await inspectInvite(await getDb(), token, new Date()), signed_in: signedIn }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    if (err instanceof DomainError) {
      const res = jsonError(err);
      res.cookies.delete({ name: INVITE_COOKIE, path: '/api/groups' });
      return res;
    }
    return jsonError(err);
  }
}
