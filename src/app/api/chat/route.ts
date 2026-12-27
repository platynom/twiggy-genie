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
import { getMenu, getWithheldDescriptionFlags } from '@/domain/menu';
import type { PreviewOrderResponse } from '@/domain/preview';
import { buildAssistantView, buildPreviewEvidence, restaurantIdsInTraces } from '@/agent/evidence';
import type { ToolTraceEntry } from '@/agent/types';
import { isEnabled } from '@/lib/flags';
import { parsePlanRequest } from '@/agent/plan-request';
import { retirePendingApproval } from '@/agent/turn-state';
import { replyLanguage, say } from '@/agent/hindi';
import { formatPlanReply } from '@/agent/plan-reply';
import { proposePlan } from '@/domain/plan-service';
import { MAX_PORTIONS, unverifiableMessage } from '@/domain/planner';
import { createApiToken, extractBearerToken, requireAuth } from '@/lib/auth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { applyStatedSpendLimit, loadSpendLimit } from '@/domain/spend-limit';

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

  // Explicit multi-person planning goes to the deterministic planner (a read-only web action,
  // not an MCP tool and not a model call). Everything else is a normal Genie turn.
  const planAsk = isEnabled('planner') ? parsePlanRequest(input.message) : null;
  if (planAsk) {
    const started = Date.now();
    const lang = replyLanguage(input.message, (input.state as AgentSessionState).language);
    const events: unknown[] = [];
    let reply: string;
    if (planAsk.unrecognizedAllergens.length) {
      // Ask one focused question before anything actionable: an unknown name is never assumed safe.
      reply = unverifiableMessage(planAsk.unrecognizedAllergens);
      events.push({ type: 'plan_form', prefill: { portions: planAsk.portions, cap_inr: planAsk.capInr, extra_diners: planAsk.extraDiners, cuisine: planAsk.cuisine, max_spice: planAsk.maxSpice, max_eta_minutes: planAsk.maxEtaMinutes }, unrecognized_allergens: planAsk.unrecognizedAllergens });
    } else if (planAsk.excludedCuisines.length) {
      // The planner can prefer a cuisine but has no exclusion filter: ask instead of risking it.
      const names = planAsk.excludedCuisines.map((c) => c.replace(/\b\w/g, (x) => x.toUpperCase())).join(' or ');
      reply = `I can't leave out ${names} automatically: the planner can only aim for one cuisine. Which cuisine would you like instead? Choose it in the plan card. Nothing was added to your cart.`;
      events.push({ type: 'plan_form', prefill: { portions: planAsk.portions, cap_inr: planAsk.capInr, extra_diners: planAsk.extraDiners, cuisine: planAsk.cuisine, max_spice: planAsk.maxSpice, max_eta_minutes: planAsk.maxEtaMinutes } });
    } else if (planAsk.portions !== null && planAsk.portions > MAX_PORTIONS) {
      // Never downsize silently: explain the limit and ask, with nothing actionable.
      reply = `Plans cover up to ${MAX_PORTIONS} portions, and you asked for ${planAsk.portions}. Should I plan for a smaller party (up to ${MAX_PORTIONS}), or would you rather split this into two orders? Nothing was added to your cart.`;
      events.push({ type: 'plan_form', prefill: { portions: null, cap_inr: planAsk.capInr, extra_diners: planAsk.extraDiners, cuisine: planAsk.cuisine, max_spice: planAsk.maxSpice, max_eta_minutes: planAsk.maxEtaMinutes }, requested_portions: planAsk.portions });
    } else if (planAsk.portions === null) {
      reply = say(lang, 'How many people should I plan for? Fill in the plan card and I\'ll check every open restaurant in your city.',
        'Kitne logon ke liye plan karna hai? Plan card bhar dijiye, main aapke sheher ke saare khule restaurants check kar lunga.', 'कितने लोगों के लिए प्लान करना है? प्लान कार्ड भर दीजिए, मैं आपके शहर के सारे खुले रेस्टोरेंट देख लूँगा।');
      events.push({ type: 'plan_form', prefill: { portions: null, cap_inr: planAsk.capInr, extra_diners: planAsk.extraDiners, cuisine: planAsk.cuisine, max_spice: planAsk.maxSpice, max_eta_minutes: planAsk.maxEtaMinutes } });
    } else {
      const planInput = {
        portions: planAsk.portions, cap_inr: planAsk.capInr, extra_diners: planAsk.extraDiners,
        cuisine: planAsk.cuisine, max_spice: planAsk.maxSpice, max_eta_minutes: planAsk.maxEtaMinutes,
      };
      const proposal = await proposePlan({ db, userId: auth.user.id, profile: auth.profile }, planInput);
      reply = formatPlanReply(proposal, planAsk.unrecognizedAllergens, lang);
      events.push({ type: 'plan_proposed', proposal, unrecognized_allergens: planAsk.unrecognizedAllergens });
    }
    const body = [...events, { type: 'text_delta', text: reply }, {
      type: 'done', reply, provider: 'planner', model: 'deterministic', toolCalls: 0, inputTokens: 0, outputTokens: 0,
      estimatedCostUsd: 0, latencyMs: Date.now() - started,
      // A planning message is an intervening request: any earlier preview or pending second
      // confirmation is retired, exactly as in the agent loop.
      state: retirePendingApproval(input.state as AgentSessionState), traces: [],
    }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } });
  }

  // A limit stated in this message is stored on the server BEFORE Genie runs, so it holds even if the
  // edit that came with it is rejected, and it binds the web cart, REST and MCP clients alike. The
  // limit Genie sees always comes from the server; a value echoed back by the browser is ignored.
  const userCtx = { db, userId: auth.user.id, profile: auth.profile };
  try {
    await applyStatedSpendLimit(userCtx, input.message);
    const stored = await loadSpendLimit(db, auth.user.id);
    enrichedState.spendCapInr = stored?.maxTotalInr ?? null;
  } catch (err) {
    return jsonError(err);
  }

  const bearer = extractBearerToken(req);
  const internal = bearer ? null : await createApiToken(db, auth.user.id, 'genie-chat-internal');
  const stream = new ReadableStream({
    async start(controller) {
      const write = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      // Events are written in order; a preview waits for its evidence (one local DB read, no model call).
      const turnTraces: ToolTraceEntry[] = [];
      let turnCapInr: number | null = typeof enrichedState.spendCapInr === 'number' ? enrichedState.spendCapInr : null;
      let queue: Promise<void> = Promise.resolve();
      const withEvidence = async (event: AgentEvent) => {
        if (event.type === 'tool_result') turnTraces.push(event.entry);
        if (event.type !== 'preview_shown' || !(isEnabled('whyThis') || isEnabled('assistantSaw'))) return write(event);
        const preview = event.preview as PreviewOrderResponse;
        let evidence = null;
        let assistantSaw = null;
        let withheld: Array<{ id: string; flags: string[] }> = [];
        try {
          if (isEnabled('whyThis')) {
            const menu = await getMenu({ db, userId: auth!.user.id, profile: auth!.profile }, preview.restaurant_id).catch(() => null);
            evidence = buildPreviewEvidence({
              preview, menu, traces: turnTraces,
              profile: { diet: auth!.profile.diet, allergenCount: auth!.profile.allergens.length, defaultBudget: auth!.profile.defaultBudget },
              spendCapInr: turnCapInr,
            });
          }
          if (isEnabled('assistantSaw')) {
            assistantSaw = buildAssistantView(turnTraces);
            withheld = await getWithheldDescriptionFlags(db, restaurantIdsInTraces(turnTraces)).catch(() => []);
          }
        } catch {
          evidence = null; // evidence is explanatory only; never block a preview on it
        }
        write({ ...event, evidence, assistant_saw: assistantSaw, withheld_description_flags: withheld });
      };
      const send = (event: AgentEvent | { type: 'error'; message: string }) => {
        if (event.type === 'error') {
          queue = queue.then(() => write(event));
          return;
        }
        if (event.type === 'tool_result' && event.entry) {
          // Track the cap the agent is using this turn for the evidence panel.
          const cap = (event.entry.args as { max_total_inr?: number }).max_total_inr;
          if (typeof cap === 'number') turnCapInr = cap;
        }
        queue = queue.then(() => withEvidence(event));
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
        console.error('chat turn failed:', err instanceof Error ? err.message.slice(0, 200) : 'unknown');
        send({
          type: 'error',
          // The technical reason is for the log, never for the chat window.
          message: say(replyLanguage(input.message, enrichedState.language), 'Genie is busy right now. Please check your cart and try again in a few seconds.',
            'Genie abhi busy hai. Cart dekh lijiye aur kuch second baad dobara try kijiye.', 'Genie अभी व्यस्त है। कार्ट देख लीजिए और कुछ सेकंड बाद दोबारा कोशिश कीजिए।'),
        });
      } finally {
        await queue.catch(() => undefined);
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
