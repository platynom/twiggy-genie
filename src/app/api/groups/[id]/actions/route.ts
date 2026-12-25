/**
 * What: POST /api/groups/[id]/actions — one member action with the expected group revision.
 * Why: Contribute, meal extras, ready, leave, host decline/restore/settings/freeze/reopen.
 *      A stale revision returns 409 GROUP_CHANGED with the latest view.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { groupAction, type MemberAction } from '@/domain/groups';
import { MAX_PORTIONS } from '@/domain/planner';
import { noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('contribute'), dish_id: z.string().regex(/^D\d{4,5}$/), quantity: z.number().int().min(0).max(50) }),
  z.object({ action: z.literal('set_extras'), extra_diet: diet.nullable(), extra_allergens: z.array(z.string().trim().min(1).max(40)).max(12) }),
  z.object({ action: z.literal('ready'), ready: z.boolean() }),
  z.object({ action: z.literal('leave') }),
  z.object({ action: z.enum(['decline', 'restore']), contribution_id: z.string().min(4).max(40) }),
  z.object({ action: z.literal('settings'), cap_inr: z.number().int().min(1).max(1_000_000).nullable().optional(), planned_portions: z.number().int().min(1).max(MAX_PORTIONS).optional(), clear_reserved_rules: z.boolean().optional() }),
  z.object({ action: z.literal('adopt_plan'), restaurant_id: z.string().regex(/^R\d{3,4}$/), lines: z.array(z.object({ dish_id: z.string().regex(/^D\d{4,5}$/), quantity: z.number().int().min(1).max(50) })).min(1).max(10) }),
  z.object({ action: z.literal('freeze'), accept_portion_difference: z.boolean().optional() }),
  z.object({ action: z.literal('reopen') }),
]);
const schema = z.object({ expected_revision: z.number().int().min(1) }).and(action);

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => {
    const body = schema.parse(await req.json().catch(() => ({})));
    const view = await groupAction(ctx, id, body.expected_revision, body as MemberAction);
    return noStore(view ?? { left: true });
  }, 'group_user');
}
