/**
 * What: POST /api/groups/[id]/abandon — host ends the draft; an imported group cart is cleared.
 * Why: The safe way out of a locked group cart. Always available, whatever the feature flags say.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { abandonGroup } from '@/domain/groups';
import { noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => noStore(await abandonGroup(ctx, id)), 'group_user');
}
