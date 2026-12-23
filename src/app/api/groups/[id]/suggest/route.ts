/**
 * What: GET /api/groups/[id]/suggest — host-only plan that suits everyone in the group right now.
 * Why: When a new restriction knocks out dishes, the host can re-plan with the same deterministic
 *      planner. Read-only; adopting it is a separate, revisioned action. Returns dishes only.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { suggestForGroup } from '@/domain/groups';
import { noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => noStore(await suggestForGroup(ctx, id)), 'group_user');
}
