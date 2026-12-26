/**
 * What: POST /api/plan/apply — put a reviewed plan into the user's cart (web action, no order).
 * Why: Re-validates everything server-side and writes all lines + plan restrictions atomically.
 *      Checkout still needs preview_order and a separate explicit yes over MCP.
 * Called by: src/components/chat/PlanCard.tsx.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { applyPlan } from '@/domain/plan-service';
import { isEnabled } from '@/lib/flags';
import { disabled, planInputSchema, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const applySchema = z.object({
  plan: planInputSchema,
  restaurant_id: z.string().regex(/^R\d{3,4}$/),
  lines: z.array(z.object({ dish_id: z.string().regex(/^D\d{4,5}$/), quantity: z.number().int().min(1).max(50) })).min(1).max(10),
  expected_cart_version: z.string().min(1).max(80),
  on_conflict: z.enum(['replace', 'keep']).optional(),
  // Required on the web route: a plan is applied only at the total the user reviewed.
  expected_total_inr: z.number().int().min(0).max(10_000_000),
});

export async function POST(req: NextRequest) {
  if (!isEnabled('planner')) return disabled();
  return withPlanAuth(req, async (ctx) => {
    const input = applySchema.parse(await req.json().catch(() => ({})));
    return NextResponse.json(await applyPlan(ctx, input), { headers: { 'Cache-Control': 'no-store' } });
  });
}
