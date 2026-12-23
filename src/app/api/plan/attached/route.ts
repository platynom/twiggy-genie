/**
 * What: GET/DELETE /api/plan/attached — show or explicitly leave the plan attached to the cart.
 * Why: Leaving a plan is a visible action; it keeps the cart and invalidates earlier previews
 *      (their constraint digest no longer matches). Works even when the planner UI flag is off,
 *      so restrictions can always be inspected and removed.
 * Called by: src/app/chat/page.tsx.
 */
import { NextRequest, NextResponse } from 'next/server';
import { loadCartConstraints } from '@/domain/cart-constraints';
import { attachedView, leavePlan } from '@/domain/plan-service';
import { withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withPlanAuth(req, async (ctx) =>
    NextResponse.json({ attached_plan: attachedView(await loadCartConstraints(ctx.db, ctx.userId)) }, { headers: { 'Cache-Control': 'no-store' } }));
}

export async function DELETE(req: NextRequest) {
  return withPlanAuth(req, async (ctx) => NextResponse.json(await leavePlan(ctx)));
}
