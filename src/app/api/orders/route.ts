/**
 * What: GET/POST /api/orders routes for listing user orders or placing an order.
 * Why: Requires a valid confirmation_id from preview_order via placeOrder.
 * Called by: src/app/chat/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { listOrders, placeOrder } from '@/domain/order';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const placeSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_ack: z.boolean().optional(),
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
    const db = await getDb();
    const orders = await listOrders({ db, userId: auth.user.id, profile: auth.profile });
    return NextResponse.json({ orders });
  } catch (err) {
    return jsonError(err);
  }
}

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
    const input = placeSchema.parse(body);
    const db = await getDb();
    const result = await placeOrder(
      { db, userId: auth.user.id, profile: auth.profile },
      input,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
