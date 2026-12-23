/**
 * What: POST /api/groups/invites/hold — validate an invite secret and keep it in an httpOnly cookie.
 * Why: Lets a guest sign in or sign up and come back without the secret in any URL or storage.
 *      Returns only a minimal summary (host alias, city, restaurant, counts). Rate-limited by IP.
 * Called by: src/app/groups/join/page.tsx.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { jsonError } from '@/domain/errors';
import { inspectInvite } from '@/domain/groups';
import { isEnabled } from '@/lib/flags';
import { INVITE_COOKIE, inviteCookieOptions } from '@/lib/invite-cookie';
import { groupsDisabled } from '@/lib/plan-http';
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isEnabled('groups')) return groupsDisabled();
  const rl = checkRateLimit('invite_ip', getClientIp(req), 30);
  if (!rl.allowed) return rateLimitResponse(rl) as NextResponse;
  try {
    const { token } = z.object({ token: z.string().min(20).max(64) }).parse(await req.json().catch(() => ({})));
    const summary = await inspectInvite(await getDb(), token, new Date());
    const res = NextResponse.json({ invite: summary }, { headers: { 'Cache-Control': 'private, no-store' } });
    res.cookies.set(INVITE_COOKIE, token, inviteCookieOptions());
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
