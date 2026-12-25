/**
 * What: Shared request parsing, auth and error mapping for the /api/plan and /api/groups web actions.
 * Why: Keeps those routes identical in validation, rate limiting, error shape and no-store caching.
 * Called by: src/app/api/plan/*, src/app/api/groups/*.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { normalizeAllergenList } from '@/domain/allergens';
import { DomainError, jsonError } from '@/domain/errors';
import { GroupChangedError } from '@/domain/groups';
import { PlanConflictError, type PlanInput } from '@/domain/plan-service';
import { MAX_PORTIONS } from '@/domain/planner';
import type { DomainContext } from '@/domain/types';
import { requireAuth } from '@/lib/auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const planInputSchema = z.object({
  portions: z.number().int().min(1).max(MAX_PORTIONS),
  cap_inr: z.number().int().min(1).max(1_000_000).nullable(),
  city: z.string().trim().max(80).nullable().optional(),
  extra_diners: z.array(z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string().trim().min(1).max(40)).max(12),
  })).max(MAX_PORTIONS),
  cuisine: z.string().trim().max(40).nullable().optional(),
  max_spice: z.number().int().min(0).max(5).nullable().optional(),
  max_eta_minutes: z.number().int().min(10).max(240).nullable().optional(),
  query: z.string().trim().max(80).nullable().optional(),
}).transform((v): PlanInput => ({
  ...v,
  extra_diners: v.extra_diners.map((d) => ({ diet: d.diet, allergens: normalizeAllergenList(d.allergens) })),
}));

const limitPerMin = Number(process.env.RATE_LIMIT_PLAN_PER_MIN ?? 60);

export async function withPlanAuth(
  req: NextRequest,
  work: (ctx: DomainContext) => Promise<NextResponse>,
  bucket = 'plan_user',
): Promise<NextResponse> {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      return NextResponse.json({ error_code: 'UNAUTHORIZED', message: 'Not signed in.', next_step: 'Log in and retry.' }, { status: 401 });
    }
    const rl = checkRateLimit(bucket, auth.user.id, limitPerMin);
    if (!rl.allowed) return rateLimitResponse(rl) as NextResponse;
    return await work({ db: await getDb(), userId: auth.user.id, profile: auth.profile });
  } catch (err) {
    if (err instanceof GroupChangedError) {
      return NextResponse.json({ error_code: err.errorCode, message: err.message, next_step: err.nextStep, group: err.view, ...(err.diff ? { diff: err.diff } : {}) }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
    }
    if (err instanceof PlanConflictError) {
      return NextResponse.json({ error_code: err.errorCode, message: err.message, next_step: err.nextStep, ...err.details }, { status: 409 });
    }
    if (err instanceof DomainError || err instanceof z.ZodError) return jsonError(err);
    return jsonError(err);
  }
}

export function noStore(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): NextResponse {
  return NextResponse.json(body, { status: init.status ?? 200, headers: { 'Cache-Control': 'private, no-store', ...(init.headers ?? {}) } });
}

export function groupsDisabled(): NextResponse {
  return NextResponse.json({ error_code: 'FEATURE_DISABLED', message: 'Starting or joining groups is switched off on this deployment.', next_step: 'Existing group carts can still be reviewed or abandoned from the group page.' }, { status: 404 });
}

export function disabled(): NextResponse {
  return NextResponse.json({ error_code: 'FEATURE_DISABLED', message: 'Meal planning is switched off on this deployment.', next_step: 'Use normal chat ordering.' }, { status: 404 });
}
