/**
 * What: POST /api/chat SSE streaming endpoint running Genie over /mcp.
 * Why: Applies per-user 20/min rate limit, mints an internal Bearer token, and streams AgentEvents.
 * Called by: src/app/chat/page.tsx.
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { apiTokens } from '@/db/schema';
import { getDb } from '@/db/client';
import { runAgentTurn } from '@/agent/loop';
import type { AgentEvent, AgentSessionState } from '@/agent/types';
import { DomainError, jsonError } from '@/domain/errors';
import { getTimeOfDaySuggestions } from '@/domain/suggestions';
import { createApiToken, extractBearerToken, requireAuth } from '@/lib/auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      }),
    )
    .optional()
    .default([]),
  state: z.record(z.unknown()).optional().default({}),
});

export async function POST(req: NextRequest) {
  let auth;
  try {
    auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Log in first to chat with Twiggy Genie.',
        'Visit /login or send Authorization: Bearer <token>.',
        401,
      );
    }
  } catch (err) {
    return jsonError(err);
  }

  // Per-user rate limit so a single visitor cannot drain the daily LLM quota.
  const chatLimitPerMin = Number(process.env.RATE_LIMIT_CHAT_PER_MIN ?? 20);
  const rl = checkRateLimit('chat_user', auth.user.id, chatLimitPerMin);
  if (!rl.allowed) {
    return rateLimitResponse(rl);
  }

  let input;
  try {
    const body = await req.json();
    input = chatSchema.parse(body);
  } catch (err) {
    return jsonError(err);
  }

  const db = await getDb();
  const origin = req.nextUrl.origin;
  const encoder = new TextEncoder();
  const tod = await getTimeOfDaySuggestions(
    { db, userId: auth.user.id, profile: auth.profile },
    3,
  );
  const enrichedState: AgentSessionState = {
    ...(input.state as AgentSessionState),
    timeOfDaySuggestions: tod,
  };

  const bearer = extractBearerToken(req);
  const internal = bearer ? null : await createApiToken(db, auth.user.id, 'genie-chat-internal');
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: AgentEvent | { type: 'error'; message: string }) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      try {
        await runAgentTurn({
          bearerToken: bearer ?? internal!.token,
          baseUrl: origin,
          profile: {
            diet: auth.profile.diet,
            allergens: auth.profile.allergens,
            city: auth.profile.city,
            defaultBudget: auth.profile.defaultBudget,
          },
          history: input.history,
          userMessage: input.message,
          state: enrichedState,
          onEvent: (ev) => send(ev),
        });
      } catch (err) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : 'Agent turn failed',
        });
      } finally {
        try {
          if (internal) await db.delete(apiTokens).where(eq(apiTokens.id, internal.id));
        } finally {
          controller.close();
        }
      }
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
