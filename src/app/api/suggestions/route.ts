/**
 * What: GET /api/suggestions IST time-of-day compliant meal suggestions route.
 * Why: Returns 3 open, diet- and allergen-safe dishes matching the current meal slot.
 * Called by: REST clients and chat assistant.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { getTimeOfDaySuggestions } from '@/domain/suggestions';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or pass Authorization: Bearer <token>.',
        401,
      );
    }
    const db = await getDb();
    const res = await getTimeOfDaySuggestions(
      { db, userId: auth.user.id, profile: auth.profile },
      3,
    );
    return NextResponse.json(res);
  } catch (err) {
    return jsonError(err);
  }
}
