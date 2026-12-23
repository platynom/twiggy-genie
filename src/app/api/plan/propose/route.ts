/**
 * What: POST /api/plan/propose — read-only meal plan for N portions, a cap and extra diners.
 * Why: Web action for the planner; never changes the cart or creates an order. Not an MCP tool.
 * Called by: src/components/chat/PlanCard.tsx.
 */
import { NextRequest, NextResponse } from 'next/server';
import { proposePlan } from '@/domain/plan-service';
import { isEnabled } from '@/lib/flags';
import { disabled, planInputSchema, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isEnabled('planner')) return disabled();
  return withPlanAuth(req, async (ctx) => {
    const input = planInputSchema.parse(await req.json().catch(() => ({})));
    return NextResponse.json(await proposePlan(ctx, input), { headers: { 'Cache-Control': 'no-store' } });
  });
}
