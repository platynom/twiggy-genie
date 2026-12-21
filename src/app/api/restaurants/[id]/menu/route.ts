/**
 * What: GET /api/restaurants/[id]/menu dish compliance route.
 * Why: Returns allowed_for_you/blocked_reasons; opt-in sanitized description for web UI.
 * Called by: src/app/chat/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { getMenu } from '@/domain/menu';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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

    const { id } = await context.params;
    const includeDescriptions = req.nextUrl.searchParams.get('include_descriptions') === '1';
    const db = await getDb();
    const result = await getMenu(
      { db, userId: auth.user.id, profile: auth.profile },
      id,
      { includeDescriptions },
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
