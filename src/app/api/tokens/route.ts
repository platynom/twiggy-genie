/**
 * What: GET/POST /api/tokens routes for listing and minting personal MCP Bearer tokens.
 * Why: Stores only SHA-256 token hashes and reveals the raw token once on creation.
 * Called by: src/app/connect/page.tsx, src/app/profile/page.tsx.
 */

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { apiTokens } from '@/db/schema';
import { DomainError, jsonError } from '@/domain/errors';
import { createApiToken, requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createTokenSchema = z.object({
  label: z.string().min(1).max(64).optional().default('mcp-client'),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or send Authorization: Bearer <token>.',
        401,
      );
    }
    const db = await getDb();
    const rows = await db
      .select({
        id: apiTokens.id,
        label: apiTokens.label,
        token_prefix: apiTokens.tokenPrefix,
        last_used_at: apiTokens.lastUsedAt,
        revoked_at: apiTokens.revokedAt,
        created_at: apiTokens.createdAt,
      })
      .from(apiTokens)
      .where(eq(apiTokens.userId, auth.user.id));

    return NextResponse.json({ tokens: rows });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in first to mint an MCP bearer token.',
        401,
      );
    }
    const body = await req.json().catch(() => ({}));
    const input = createTokenSchema.parse(body);
    const db = await getDb();
    const created = await createApiToken(db, auth.user.id, input.label);

    return NextResponse.json(
      {
        id: created.id,
        label: created.label,
        token_prefix: created.tokenPrefix,
        token: created.token,
      },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
