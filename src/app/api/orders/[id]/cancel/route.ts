/**
 * What: POST /api/orders/[id]/cancel route allowing cancellation in PLACED/ACCEPTED.
 * Why: Thin REST wrapper enforcing ownership and status rules in cancelOrder.
 * Called by: src/app/chat/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { cancelOrder } from '@/domain/order';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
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
    const result = await cancelOrder({ db, userId: auth.user.id, profile: auth.profile }, id);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
