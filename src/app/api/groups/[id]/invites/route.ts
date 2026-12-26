/**
 * What: POST /api/groups/[id]/invites (host: new expiring link) and DELETE (host: revoke all).
 * Why: The secret is returned once, inside the URL fragment, and stored only as a SHA-256 hash.
 *      The link is built from APP_BASE_URL when set, else the request origin.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { createInvite, revokeInvites } from '@/domain/groups';
import { isEnabled } from '@/lib/flags';
import { groupsDisabled, noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isEnabled('groups')) return groupsDisabled();
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => {
    const { expected_revision } = z.object({ expected_revision: z.number().int().min(1) }).parse(await req.json().catch(() => ({})));
    const invite = await createInvite(ctx, id, expected_revision);
    const origin = (process.env.APP_BASE_URL?.trim() || req.nextUrl.origin).replace(/\/$/, '');
    return noStore({ url: `${origin}/groups/join#t=${invite.token}`, expires_at: invite.expires_at }, { status: 201 });
  }, 'group_user');
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => noStore(await revokeInvites(ctx, id)), 'group_user');
}
