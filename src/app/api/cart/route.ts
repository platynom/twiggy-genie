/**
 * What: GET/DELETE /api/cart routes for viewing or clearing the user cart.
 * Why: Enforces strict per-user cart isolation via requireAuth.
 * Called by: src/app/chat/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { clearCart, viewCart } from '@/domain/cart';
import { DomainError, jsonError } from '@/domain/errors';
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
    const result = await viewCart({ db, userId: auth.user.id, profile: auth.profile });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: NextRequest) {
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
    await clearCart({ db, userId: auth.user.id, profile: auth.profile });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
