/**
 * What: GET /api/restaurants structured search route.
 * Why: Applies user diet/allergen profile compliance automatically via searchRestaurants.
 * Called by: REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { searchRestaurants } from '@/domain/search';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  city: z.string().optional(),
  query: z.string().optional(),
  cuisine: z.string().optional(),
  veg_only: z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1').optional(),
  max_price: z.coerce.number().nonnegative().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().positive().optional(),
  spice: z.enum(['mild', 'medium', 'spicy', 'extra_spicy']).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or pass Authorization: Bearer <token>.',
        401,
      );
    }

    const sp = req.nextUrl.searchParams;
    const input = querySchema.parse({
      city: sp.get('city') ?? undefined,
      query: sp.get('query') ?? sp.get('q') ?? undefined,
      cuisine: sp.get('cuisine') ?? undefined,
      veg_only: sp.get('veg_only') ?? sp.get('veg') ?? undefined,
      max_price: sp.get('max_price') ?? undefined,
      min_rating: sp.get('min_rating') ?? undefined,
      max_eta_minutes: sp.get('max_eta_minutes') ?? undefined,
      spice: sp.get('spice') ?? undefined,
    });

    const includeDescriptions = sp.get('include_descriptions') === '1';
    const db = await getDb();
    const result = await searchRestaurants(
      { db, userId: auth.user.id, profile: auth.profile },
      input,
      { includeDescriptions },
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
