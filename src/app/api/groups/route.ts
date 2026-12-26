/**
 * What: POST /api/groups (start a group from a plan) and GET /api/groups (my recent groups).
 * Why: Web actions for shared-link group drafts; not MCP tools. Creation can be switched off;
 *      existing groups stay viewable and their cart protections stay in force.
 * Called by: src/components/chat/PlanCard.tsx, src/app/groups/[id]/page.tsx.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { createGroup, listMyGroups } from '@/domain/groups';
import { MAX_PORTIONS } from '@/domain/planner';
import { isEnabled } from '@/lib/flags';
import { groupsDisabled, noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  planned_portions: z.number().int().min(1).max(MAX_PORTIONS),
  cap_inr: z.number().int().min(1).max(1_000_000).nullable(),
  city: z.string().trim().max(80).nullable().optional(),
  cuisine: z.string().trim().max(40).nullable().optional(),
  max_spice: z.number().int().min(0).max(5).nullable().optional(),
  max_eta_minutes: z.number().int().min(10).max(240).nullable().optional(),
  restaurant_id: z.string().regex(/^R\d{3,4}$/),
  alias: z.string().trim().max(24).nullable().optional(),
  reserved_diners: z.array(z.object({ diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']), allergens: z.array(z.string().trim().min(1).max(40)).max(12) })).max(MAX_PORTIONS).optional(),
  seed_lines: z.array(z.object({ dish_id: z.string().regex(/^D\d{4,5}$/), quantity: z.number().int().min(1).max(50) })).max(10).optional(),
});

export async function POST(req: NextRequest) {
  if (!isEnabled('groups')) return groupsDisabled();
  return withPlanAuth(req, async (ctx) => noStore(await createGroup(ctx, schema.parse(await req.json().catch(() => ({})))), { status: 201 }), 'group_user');
}

export async function GET(req: NextRequest) {
  return withPlanAuth(req, async (ctx) => noStore({ groups: await listMyGroups(ctx) }), 'group_user');
}
