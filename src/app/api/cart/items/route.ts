/**
 * What: POST /api/cart/items route for adding, updating, or removing a dish.
 * Why: Delegates diet/allergen/open checks to addToCart in the domain layer.
 * Called by: Web UI and REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { addToCart } from '@/domain/cart';
import { DomainError, jsonError } from '@/domain/errors';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const addItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
  replace_dish_id: z.string().min(1).optional(),
  replace_cart: z.boolean().optional(),
  mode: z.enum(['set', 'increment']).optional(),
});

export async function POST(req: NextRequest) {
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
    const body = await req.json();
    const input = addItemSchema.parse(body);
    const db = await getDb();
    const result = await addToCart(
      { db, userId: auth.user.id, profile: auth.profile },
      input,
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
