/**
 * What: GET/DELETE /api/cart routes for viewing or clearing the user cart.
 * Why: Enforces strict per-user cart isolation via requireAuth.
 * Called by: src/app/chat/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { clearCart, currentCartVersion, viewCart } from '@/domain/cart';
import { DomainError, jsonError } from '@/domain/errors';
import { loadHardLimits, summarizeBudget } from '@/domain/spend-limit';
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
    const cartCtx = { db, userId: auth.user.id, profile: auth.profile };
    const result = await viewCart(cartCtx);
    // Conditional read for cross-client sync: unchanged carts answer 304 with no body.
    const version = await currentCartVersion(cartCtx, result);
    // Additive field for the web cart meter, computed from the same rows that enforce the limits.
    const budget = summarizeBudget(result.total_inr, await loadHardLimits(cartCtx), auth.profile.defaultBudget);
    const etag = `"${version}"`;
    const headers = { ETag: etag, 'Cache-Control': 'private, no-cache' };
    if (req.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers });
    return NextResponse.json({ ...result, cart_version: version, budget }, { headers });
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
