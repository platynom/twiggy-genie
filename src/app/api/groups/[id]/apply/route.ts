/**
 * What: POST /api/groups/[id]/apply — host imports the frozen revision into the host's own cart.
 * Why: One transaction, idempotent (a repeat returns already_applied), never an order.
 *      Checkout still needs Genie's preview_order and a separate explicit yes over MCP.
 *      Works with the groups flag off so an existing frozen draft can be finished or abandoned.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { applyGroupToCart } from '@/domain/groups';
import { noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ expected_revision: z.number().int().min(1), expected_cart_version: z.string().min(1).max(80), on_conflict: z.literal('replace').optional() });

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => noStore(await applyGroupToCart(ctx, id, schema.parse(await req.json().catch(() => ({}))))), 'group_user');
}
