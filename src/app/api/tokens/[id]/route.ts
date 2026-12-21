/**
 * What: DELETE /api/tokens/[id] route revoking a user-owned MCP Bearer token.
 * Why: Enforces strict user scoping so users cannot revoke someone else’s token.
 * Called by: src/app/connect/page.tsx.
 */

import { and, eq, isNull } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { apiTokens } from '@/db/schema';
import { DomainError, jsonError } from '@/domain/errors';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in first to revoke an MCP bearer token.',
        401,
      );
    }

    const { id } = await context.params;
    const db = await getDb();
    const updated = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiTokens.id, id),
          eq(apiTokens.userId, auth.user.id),
          isNull(apiTokens.revokedAt),
        ),
      )
      .returning({ id: apiTokens.id, revoked_at: apiTokens.revokedAt });

    if (updated.length === 0) {
      throw new DomainError(
        'TOKEN_NOT_FOUND',
        `Active token "${id}" was not found for your account.`,
        'Refresh the token list and verify the token ID.',
        404,
      );
    }

    return NextResponse.json({ ok: true, id: updated[0].id, revoked_at: updated[0].revoked_at });
  } catch (err) {
    return jsonError(err);
  }
}
