/**
 * What: POST /api/orders/preview route returning safety receipt + confirmation_id.
 * Why: Thin REST wrapper around previewOrder domain guardrail.
 * Called by: REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { previewOrder } from '@/domain/preview';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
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
    const result = await previewOrder({ db, userId: auth.user.id, profile: auth.profile });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
