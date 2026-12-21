/**
 * What: GET /api/preferences/usual returning a safe repeat-order suggestion.
 * Why: Re-validates past favorites against current diet/allergens/open status.
 * Called by: src/app/chat/page.tsx.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { getUsualOrderSuggestion } from '@/domain/preferences';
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
    const usual = await getUsualOrderSuggestion({
      db,
      userId: auth.user.id,
      profile: auth.profile,
    });
    return NextResponse.json({ usual });
  } catch (err) {
    return jsonError(err);
  }
}
