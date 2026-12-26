/**
 * What: DELETE /api/cart/limit removes the user's stated order limit.
 * Why: The cart meter offers "Remove limit" as an explicit user action. Only the order limit is
 *      removed; an attached meal-plan or group cap keeps applying. Setting or raising a limit is done
 *      by saying it to Genie ("keep it under ₹800").
 * Called by: src/components/chat/ChatSidebars.tsx (via src/app/chat/page.tsx).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { withCartTransaction } from '@/domain/cart';
import { DomainError, jsonError } from '@/domain/errors';
import { clearSpendLimit } from '@/domain/spend-limit';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) throw new DomainError('UNAUTHORIZED', 'Authentication required.', 'Log in or pass Authorization: Bearer <token>.', 401);
    const db = await getDb();
    const removed = await withCartTransaction({ db, userId: auth.user.id, profile: auth.profile }, (locked) => clearSpendLimit(locked));
    return NextResponse.json({ removed });
  } catch (err) {
    return jsonError(err);
  }
}
