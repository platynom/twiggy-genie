/**
 * What: GET /api/orders/[id] user-scoped order tracking route.
 * Why: Returns simulated order lifecycle status via trackOrder.
 * Called by: REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { trackOrder } from '@/domain/order';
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
    const db = await getDb();
    const result = await trackOrder({ db, userId: auth.user.id, profile: auth.profile }, id);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
