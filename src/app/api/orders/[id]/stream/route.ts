/**
 * What: GET /api/orders/[id]/stream SSE live order-status push endpoint.
 * Why: Streams simulated status changes into /chat until DELIVERED/CANCELLED.
 * Called by: src/app/chat/page.tsx (EventSource).
 */

import { NextRequest } from 'next/server';
import { getDb } from '@/db/client';
import { DomainError, jsonError } from '@/domain/errors';
import { trackOrder } from '@/domain/order';
import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * G3: Server-Sent Events (SSE) stream pushing simulated order status updates
 * strictly scoped to the owning user (`ORDER_NOT_FOUND` on cross-user access).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  let auth;
  try {
    auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or send Authorization: Bearer <token>.',
        401,
      );
    }
  } catch (err) {
    return jsonError(err);
  }

  const { id } = await context.params;
  const db = await getDb();

  let initial;
  try {
    initial = await trackOrder({ db, userId: auth.user.id, profile: auth.profile }, id);
  } catch (err) {
    return jsonError(err);
  }

  const encoder = new TextEncoder();
  const once = req.nextUrl.searchParams.get('once') === '1';

  const stream = new ReadableStream({
    async start(controller) {
      let lastStatus = initial.status;
      let closed = false;
      const timerRef: { id?: ReturnType<typeof setInterval> } = {};

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timerRef.id) clearInterval(timerRef.id);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const push = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      req.signal.addEventListener('abort', cleanup);
      push('status', initial);

      if (once || initial.status === 'DELIVERED' || initial.status === 'CANCELLED') {
        cleanup();
        return;
      }

      let ticks = 0;
      timerRef.id = setInterval(async () => {
        ticks += 1;
        if (closed || ticks > 90) {
          cleanup();
          return;
        }
        try {
          const latest = await trackOrder(
            { db, userId: auth.user.id, profile: auth.profile },
            id,
          );
          if (latest.status !== lastStatus) {
            lastStatus = latest.status;
            push('status', latest);
          } else {
            push('heartbeat', { order_id: id, status: latest.status, minutes_remaining: latest.minutes_remaining });
          }
          if (latest.status === 'DELIVERED' || latest.status === 'CANCELLED') {
            cleanup();
          }
        } catch {
          cleanup();
        }
      }, 2000);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
