/**
 * What: POST /api/auth/logout session revocation route.
 * Why: Deletes the active session row and clears the auth cookie.
 * Called by: src/components/HeaderNav.tsx.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { deleteSessionByToken, SESSION_COOKIE_NAME } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    const db = await getDb();
    await deleteSessionByToken(db, token);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
