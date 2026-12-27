/**
 * What: Explicit max-8-step Genie agent loop with code-level place_order confirmation gate.
 * Why: Ensures Genie always calls /mcp and never places orders without preview + explicit yes.
 * Called by: src/app/api/chat/route.ts, scripts/eval.ts.
 */

import {
  ALLERGEN_LOOKUP_FALLBACK, ALLERGEN_NOT_FOUND, alternativeOffer, CAPABILITIES_REPLY, cartItems, cartReply, cartStatusReply, type CartSummary, checkRequestedTarget, dietConflict, findObservedDish, isAllergenAnswer, isAllergenQuestion, isCapabilityQuestion,
  isGenericReask, isVagueFoodRequest, observedDishIds, orderStatusReply, vagueQuestion,
} from './request-guards';
import { say, replyLanguage, toRoman } from './hindi';
import { claimsAnOrder, isCancelRequest, isConversational, isHandsOff, isOrderStatusRequest, isPreviewRequest, isStalling, isWithdrawal, namesAnOption, optionsReply, unsupportedAmounts } from './conversation';
import { TwiggyMcpClient } from './mcp-client';
import { decideMockStep } from './mock-provider';
import { extractQuantity, formatPreviewReply, type PreviewReplyInput } from './mock-parsers';
import { decideCartEdit } from './cart-edit';
import { evaluatePlaceOrderGate, isExplicitAffirmative } from './policy';
import { CAP_AWARE_TOOLS, parseSpendCap } from './spend-cap';
import { retirePendingApproval } from './turn-state';
import { allergyStatement, isPlace, requestedRestaurant, resolveUnavailableOrder, statedAllergens, statedPortions, withoutRestrictions } from './unavailable-order';
import type { ModelCapacity } from './model-capacity';
import { estimateCostUsd } from './pricing';
import {
  canUseMockProvider,
  createProductionCapacity,
  getGeminiApiKey,
  getGeminiModel,
  getGroqModel,
  NO_LIVE_KEY_USER_MESSAGE,
  RATE_LIMIT_USER_MESSAGE,
  runLiveLlmStep,
  type LlmKeyScope,
} from './providers';
import { isRateLimitError } from './retry';
import type {
  AgentEvent,
  AgentMessage,
  AgentSessionState,
  AgentTurnResult,
  ToolTraceEntry,
  UserProfileSummary,
} from './types';

export const MAX_TOOL_STEPS = 8;
const CLARIFICATION_ACTIONS = new Set(['search_restaurants', 'get_menu', 'add_to_cart', 'preview_order', 'track_order', 'cancel_order']);

export interface RunAgentTurnOptions {
  bearerToken: string;
  baseUrl?: string;
  profile: UserProfileSummary;
  history: AgentMessage[];
  userMessage: string;
  state: AgentSessionState;
  forceProvider?: 'mock' | 'live';
  keyScope?: LlmKeyScope;
  modelCapacity?: ModelCapacity;
  onEvent?: (event: AgentEvent) => void;
}

function summarizeToolResult(tool: string, isError: boolean, data: unknown): string {
  if (isError) {
    const err = data as { error_code?: string; message?: string };
    return `ERROR [${err?.error_code ?? 'ERR'}]: ${err?.message ?? 'Tool failed'}`;
  }
  switch (tool) {
    case 'search_restaurants': {
      const d = data as { total_results?: number; city?: string };
      return `Found ${d?.total_results ?? 0} restaurants in ${d?.city ?? ''}`;
    }
    case 'get_menu': {
      const d = data as { restaurant?: { name?: string }; dishes?: Array<{ allowed_for_you?: boolean }> };
      const allowed = d?.dishes?.filter((x) => x.allowed_for_you).length ?? 0;
      return `${d?.restaurant?.name ?? 'Menu'}: ${allowed}/${d?.dishes?.length ?? 0} dishes allowed`;
    }
    case 'add_to_cart':
    case 'view_cart': {
      const d = data as { item_count?: number; total_inr?: number };
      return `Cart: ${d?.item_count ?? 0} item(s), ₹${d?.total_inr ?? 0}`;
    }
    case 'preview_order': {
      const d = data as { total_inr?: number; safety_receipt?: { requires_high_value_ack?: boolean } };
      return `Preview ₹${d?.total_inr ?? 0}${d?.safety_receipt?.requires_high_value_ack ? ' (high-value ack required)' : ''}`;
    }
    case 'place_order': {
      const d = data as { order_id?: string; status?: string };
      return `Order ${d?.order_id ?? ''} (${d?.status ?? 'PLACED'})`;
    }
    case 'track_order':
    case 'cancel_order': {
      const d = data as { order_id?: string; status?: string };
      return `Order ${d?.order_id ?? ''}: ${d?.status ?? ''}`;
    }
    default:
      return 'OK';
  }
}

/**
 * Explicit Genie agent loop (max 8 tool steps):
 * - Calls OUR real `/mcp` endpoint over Streamable HTTP using the user's Bearer token.
 * - Enforces a CODE-LEVEL confirmation gate BEFORE `place_order` ever leaves the agent.
 * - Supports live Gemini -> Groq fallback, or deterministic mock provider when no keys exist.
 */
const READ_ONLY_TOOLS = new Set(['search_restaurants', 'get_menu', 'view_cart', 'track_order']);

export async function runAgentTurn(opts: RunAgentTurnOptions): Promise<AgentTurnResult> {
  const startMs = Date.now();
  const state: AgentSessionState = { ...opts.state };
  // Every sentence this file writes follows the user's language; the model is told the same.
  const lang = replyLanguage(opts.userMessage, state.language);
  state.language = lang;
  // An allergy said in chat holds for the rest of the conversation, not only for this message.
  const allergy = allergyStatement(opts.userMessage);
  state.avoidAllergens = [...new Set([...(state.avoidAllergens ?? []), ...allergy.stated])].filter((a) => !allergy.cleared.includes(a) && !opts.profile.allergens.includes(a));
  const roman = toRoman(opts.userMessage).trim();
  const confirming = isExplicitAffirmative(opts.userMessage) && state.previewShownInPriorTurn && state.previewConfirmationId;
  // An intervening request ends the previous approval exchange.
  if (!confirming) {
    // Shared with the planner path (src/agent/turn-state.ts). Pending one-turn actions
    // (alternative, quantity, clarification) are read below before being cleared.
    const retired = retirePendingApproval(state);
    state.previewConfirmationId = retired.previewConfirmationId;
    state.previewShownInPriorTurn = retired.previewShownInPriorTurn;
    state.highValueAskedInPriorTurn = retired.highValueAskedInPriorTurn;
    state.previewRequiresHighValueAck = retired.previewRequiresHighValueAck;
    state.previewTotalInr = retired.previewTotalInr;
  }
  // A stated limit stays active until the user changes it or an order completes the task.
  const capUpdate = parseSpendCap(opts.userMessage);
  if (capUpdate.kind === 'set') state.spendCapInr = capUpdate.maxTotalInr;
  if (capUpdate.kind === 'clear') state.spendCapInr = null;
  // A question, a request for a list or small talk is conversation: it is not the answer to an order
  // clarification, and the live model's own words are shown (src/agent/conversation.ts).
  const useMockTurn = canUseMockProvider({ forceProvider: opts.forceProvider, scope: opts.keyScope ?? 'prod' });
  const conversational = !useMockTurn &&
    !isExplicitAffirmative(opts.userMessage) && isConversational(opts.userMessage);
  const clarificationAnswered = state.awaitingClarification === true && !conversational;
  const declining = /^(?:no|nope|nah|no[, ]+wait|nahi|na|mat karo|ruko|stop|wait|not yet|hold (?:off|on)|no[, ]+hold (?:off|on)|(?:don't|don’t|do not) order(?: it| yet| now)*|(?:abhi )?order mat kar(?:o|na)?|nahi ruko|abhi nahi)[.!\s]*$/i.test(roman) || (!useMockTurn && isWithdrawal(opts.userMessage));
  // "no thanks" to an alternative offered last turn ends it. Anything longer is a new request.
  const decliningOffer = Boolean(state.pendingAlternative) &&
    /^(?:(?:no|nope|nah|nahi)(?:[\s,.!]+(?:thanks|thank you|thx|leave it|skip it|not now|that'?s (?:ok|okay|fine)|it'?s (?:ok|okay|fine)))?|never ?mind|leave it|skip it|forget it|not now|not interested)[.!\s]*$/i
      .test(roman.replace(/’/g, "'"));
  const pendingAlternative = isExplicitAffirmative(opts.userMessage) ? state.pendingAlternative : undefined;
  delete state.pendingAlternative;
  const pending = state.pendingQuantity;
  delete state.pendingQuantity;
  const plannerMessage = clarificationAnswered && pending && !extractQuantity(opts.userMessage)
    ? `Order ${pending} ${opts.userMessage}`
    : opts.userMessage;
  let clarifyingQuestions = 0;
  const traces: ToolTraceEntry[] = [];
  const stepResults: Array<{ tool: string; isError: boolean; data: unknown }> = [];

  const scope: LlmKeyScope = opts.keyScope ?? 'prod';
  const useMock = canUseMockProvider({ forceProvider: opts.forceProvider, scope });

  const capacity = opts.modelCapacity ?? (scope === 'prod' && !useMock ? createProductionCapacity() : undefined);
  const turnDeadline = scope === 'prod' ? startMs + 48_000 : undefined;
  const mcp = new TwiggyMcpClient(opts.bearerToken, opts.baseUrl, undefined,
    turnDeadline ? AbortSignal.timeout(Math.max(1, turnDeadline - Date.now())) : undefined);

  let provider = useMock
    ? 'mock'
    : getGeminiApiKey(scope)
      ? 'gemini'
      : 'groq';
  let model = useMock
    ? 'mock'
    : getGeminiApiKey(scope)
      ? getGeminiModel(scope)
      : getGroqModel();
  let inputTokens = 0;
  let outputTokens = 0;
  let estimatedCostUsd = 0;
  let rateLimit429Count = 0;
  let llmCalls = 0;
  let sentBackReask = false;
  let sentBackAllergenAnswer = false;
  let sentBackAmounts = false;
  let answerOnly = false;
  let sentBackOrderClaim = false;
  let retriedEmpty = false;
  const hasOrder = Boolean(state.lastOrderId);
  const previewAsked = !useMock && isPreviewRequest(opts.userMessage) && !isHandsOff(opts.userMessage);
  const statusAsked = !useMock && isOrderStatusRequest(opts.userMessage);
  const cancelAsked = !useMock && hasOrder && !state.cartDishIds?.length && isCancelRequest(opts.userMessage);
  const mismatched = new Set<string>();
  const doneEdits = new Set<string>();
  let previewNext = false;
  const addedThisTurn = () => traces.some((t) => t.tool === 'add_to_cart' && !t.isError && Number(t.args.quantity ?? 1) > 0) &&
    Boolean((lastCart as CartSummary | undefined)?.items?.length) && !lastPreview;
  let finalReply = '';
  let lastCart: unknown;
  let lastPreview: unknown;
  let lastOrder: unknown;
  let gateBlocked: string | null = null;
  // Live-model guards (src/agent/request-guards.ts): read calls already made this turn, and how
  // often the model repeated one; whether this turn is adding an alternative the user accepted.
  const executedCalls = new Set<string>();
  let repeatedCalls = 0;
  const acceptingAlternative = Boolean(pendingAlternative) && !useMock;
  // "Order my usual": the page sends the safe repeat order from past orders; the model never sees it.
  const usualItems = !useMock && !acceptingAlternative && /^(?:please\s+)?(?:(?:order|repeat|get|add|have|i'?ll have|i want)\s+)?(?:me\s+)?(?:my|the)\s+usual(?:\s+order)?(?:\s+please)?[.!\s]*$/i.test(opts.userMessage.trim())
    ? (state.usualSuggestion?.items ?? []).slice(0, 6) : null;
  // "Same as last Friday", "pichhle wala hi": past orders cannot be looked up by date, and guessing one
  // would invent history (seen live: a dish the user never ordered).
  const pastOrder = !useMock && !acceptingAlternative && !usualItems && /\b(?:same|repeat|again|wahi|wala|pichhl[aei]|dobara|yaad|remember)\b/i.test(roman) &&
    /\b(?:last|yesterday|kal|pichhl[aei]|previous|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(roman) && !/\b(?:one|item|dish|cart|list|option)\b/i.test(roman);
  // The tool contract: a cart from another restaurant is cleared only after the user agrees.
  const replaceAgreed = /\b(?:clear|replace|empty|discard|start over|new cart)\b/i.test(opts.userMessage) || (clarificationAnswered && isExplicitAffirmative(opts.userMessage));

  // Ends the turn from tool results when the model stops without finding what the user tried to
  // order (src/agent/unavailable-order.ts). False leaves the model's own reply in place.
  const finishUnavailable = async (fromStep: number): Promise<boolean> => {
    let step = fromStep;
    const outcome = await resolveUnavailableOrder({
      message: plannerMessage, profile: opts.profile, spendCapInr: state.spendCapInr, traces, canAsk: !clarificationAnswered,
      avoid: state.avoidAllergens, language: lang,
      read: async (tool, args) => {
        if (step > MAX_TOOL_STEPS) return null;
        opts.onEvent?.({ type: 'tool_start', step, tool, args });
        const res = await mcp.callTool(tool, args).catch(() => ({
          isError: true, durationMs: 0, data: { error_code: 'READ_FAILED', message: 'The lookup did not complete.' } as unknown,
        }));
        const entry: ToolTraceEntry = { step, tool, args, isError: res.isError, durationMs: res.durationMs,
          summary: summarizeToolResult(tool, res.isError, res.data), result: res.data };
        step++;
        traces.push(entry);
        opts.onEvent?.({ type: 'tool_result', entry });
        return res;
      },
    });
    if (!outcome) return false;
    finalReply = outcome.reply;
    if (outcome.pendingAlternative) state.pendingAlternative = outcome.pendingAlternative;
    state.awaitingClarification = outcome.asks;
    clarifyingQuestions = outcome.asks ? 1 : 0;
    opts.onEvent?.({ type: 'text_delta', text: finalReply });
    return true;
  };

  try {
    for (let step = 1; step <= MAX_TOOL_STEPS; step++) {
      let decisionTool: string | undefined;
      let decisionArgs: Record<string, unknown> = {};
      let decisionReply: string | undefined;
      let statePatch: Partial<AgentSessionState> | undefined;
      let fromModel = false;
      let modelReplied = false;
      let direct = false;

      const edit = decideCartEdit(opts.userMessage, stepResults, lang);
      if (previewNext) {
        previewNext = false;
        decisionTool = 'preview_order';
      } else if (confirming && step === 1) {
        decisionTool = 'place_order';
        decisionArgs = { confirmation_id: confirming };
        if (state.previewRequiresHighValueAck) decisionArgs.high_value_ack = true;
      } else if (decliningOffer) {
        state.awaitingClarification = false;
        decisionReply = say(lang, "Okay, I haven't added it. Your cart is unchanged. Tell me if you'd like something else.",
          'Theek hai, add nahi kiya. Cart waisa hi hai. Kuch aur chahiye toh bataiye.', 'ठीक है, नहीं जोड़ा। कार्ट वैसा ही है। कुछ और चाहिए तो बताइए।');
      } else if (declining) {
        state.awaitingClarification = false;
        decisionReply = say(lang, 'I haven’t placed an order. Your cart is unchanged.', 'Theek hai, order nahi kiya. Cart waisa hi hai.', 'ठीक है, ऑर्डर नहीं किया। कार्ट वैसा ही है।');
      } else if (acceptingAlternative && step === 1) {
        // The user said yes to the alternative offered last turn. Consent to add it is not consent
        // to order: add it (the server re-checks diet, allergens and limits), then preview it.
        decisionTool = 'add_to_cart';
        decisionArgs = { dish_id: pendingAlternative!.dishId, quantity: pendingAlternative!.quantity, ...(pendingAlternative!.replaceCart ? { replace_cart: true } : {}) };
      } else if (acceptingAlternative && step === 2) {
        decisionTool = 'preview_order';
      } else if (step === 1 && cancelAsked) {
        decisionTool = 'cancel_order';
        decisionArgs = { order_id: state.lastOrderId! };
        direct = true;
      } else if (step === 1 && statusAsked && hasOrder) {
        decisionTool = 'track_order';
        decisionArgs = { order_id: state.lastOrderId! };
        direct = true;
      } else if (step === 1 && statusAsked) {
        state.awaitingClarification = false;
        decisionReply = say(lang, "I don't see an order placed in this chat, so there is nothing on its way from here. Orders placed earlier are listed in the Order Tracker on this page. If you have the order ID, send it and I'll check it.",
          'Is chat mein abhi koi order place nahi hua hai, isliye raaste mein kuch nahi hai. Purane orders isi page ke Order Tracker mein dikhte hain. Order ID ho toh bhejiye, main check kar leta hoon.',
          'इस चैट में अभी कोई ऑर्डर नहीं दिया गया है, इसलिए रास्ते में कुछ नहीं है। पुराने ऑर्डर इसी पेज के Order Tracker में दिखते हैं। ऑर्डर ID हो तो भेजिए, मैं देख लेता हूँ।');
      } else if (step === 1 && previewAsked) {
        decisionTool = 'preview_order';
      } else if (step === 1 && /^(?:preview(?: my| the)?(?: order| cart)?|checkout)$/i.test(opts.userMessage.trim())) {
        decisionTool = 'preview_order';
      } else if (usualItems && step <= usualItems.length) {
        decisionTool = 'add_to_cart';
        decisionArgs = { dish_id: usualItems[step - 1].dish_id, quantity: usualItems[step - 1].quantity };
      } else if (usualItems && usualItems.length) {
        decisionTool = 'preview_order';
      } else if (usualItems) {
        state.awaitingClarification = false;
        decisionReply = say(lang, "I don't have a usual order for you yet. What would you like today?", 'Abhi aapka koi usual order saved nahi hai. Aaj kya khana hai?', 'अभी आपका कोई पुराना ऑर्डर सेव नहीं है। आज क्या खाना है?');
      } else if (pastOrder && step === 1) {
        state.awaitingClarification = false;
        decisionReply = say(lang, "I can't look up past orders by date, so I won't guess what it was. Tell me the dish or restaurant and I'll find it.",
          'Main purane orders date se nahi dekh sakta, isliye andaza nahi lagaunga. Dish ya restaurant ka naam bataiye, main dhoondh deta hoon.', 'मैं पुराने ऑर्डर तारीख़ से नहीं देख सकता, इसलिए अंदाज़ा नहीं लगाऊँगा। डिश या रेस्टोरेंट का नाम बताइए, मैं ढूँढ देता हूँ।');
      } else if (step === 1 && isCapabilityQuestion(opts.userMessage)) {
        state.awaitingClarification = false;
        decisionReply = CAPABILITIES_REPLY;
      } else if (step === 1 && !edit && !clarificationAnswered && isVagueFoodRequest(opts.userMessage)) {
        // "something nice" names nothing to order: ask ONE question, no model call, no cart change.
        decisionReply = vagueQuestion(lang);
      } else if (edit?.kind === 'tool') {
        decisionTool = edit.tool;
        decisionArgs = edit.args;
      } else if (edit?.kind === 'reply') {
        decisionReply = edit.text;
      } else if (useMock) {
        const mockAct = decideMockStep({
          userMessage: plannerMessage,
          state: { ...state, pendingAlternative },
          profile: opts.profile,
          stepResults,
        });
        if (mockAct.kind === 'reply') {
          decisionReply = mockAct.text;
          statePatch = mockAct.statePatch;
        } else {
          decisionTool = mockAct.tool;
          decisionArgs = mockAct.args;
        }
      } else {
        let llmRes;
        try {
          llmRes = await runLiveLlmStep({
            profile: opts.profile,
            history: opts.history,
            userMessage: plannerMessage,
            toolObservations: stepResults,
            keyScope: scope,
            capacity,
            deadline: scope === 'prod' ? startMs + 36_000 : undefined,
            clarificationAnswered,
            conversational,
            answerOnly,
            extra: { now: conversational ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date()) : undefined, language: lang, avoid: state.avoidAllergens, unverifiable: allergy.unverifiable },
          });
        } catch (err) {
          // On the live site (scope === 'prod'), never fall back to mock;
          // return a clear user-facing message after Gemini -> Groq exhaustion.
          if (scope === 'prod') {
            const msg = err instanceof Error ? err.message : String(err);
            finalReply =
              msg === 'NO_LIVE_LLM_KEY'
                ? NO_LIVE_KEY_USER_MESSAGE
                : isRateLimitError(err)
                  ? RATE_LIMIT_USER_MESSAGE
                  : say(lang, 'Genie could not reach the ordering assistant. Please try again or check your cart.', 'Abhi assistant se connect nahi ho paya. Dobara try kijiye ya cart dekh lijiye.', 'अभी असिस्टेंट से कनेक्ट नहीं हो पाया। दोबारा कोशिश कीजिए या कार्ट देख लीजिए।');
            opts.onEvent?.({ type: 'text_delta', text: finalReply });
            break;
          }
          throw err;
        }
        provider = llmRes.provider;
        model = llmRes.model;
        inputTokens += llmRes.inputTokens;
        outputTokens += llmRes.outputTokens;
        estimatedCostUsd += estimateCostUsd(llmRes.model, llmRes.inputTokens, llmRes.outputTokens);
        rateLimit429Count += llmRes.rateLimit429Count;
        llmCalls += llmRes.llmCalls;
        if (llmRes.toolCall) {
          decisionTool = llmRes.toolCall.tool;
          decisionArgs = llmRes.toolCall.args;
          fromModel = true;
        } else {
          // An empty model reply is not an answer. Ask once more; after that, show what was found.
          if (llmRes.empty && !retriedEmpty && step < MAX_TOOL_STEPS) {
            retriedEmpty = true;
            answerOnly = stepResults.some((r) => !r.isError);
            continue;
          }
          decisionReply = llmRes.empty ? optionsReply(stepResults, lang, opts.userMessage) ?? say(lang, llmRes.reply ?? '', 'Aur kya madad kar sakta hoon?', 'और क्या मदद कर सकता हूँ?') : llmRes.reply;
          modelReplied = true;
        }
      }

      if (decisionReply !== undefined && clarificationAnswered && !edit && !declining && !decliningOffer && modelReplied &&
          !traces.some(({ tool }) => CLARIFICATION_ACTIONS.has(tool))) {
        // Make safe progress if the provider tries to end the turn without acting.
        decisionTool = 'search_restaurants';
        decisionArgs = {};
        decisionReply = undefined;
        statePatch = undefined;
      }

      if (statePatch) {
        Object.assign(state, statePatch);
        opts.onEvent?.({ type: 'state_update', state: { ...state } });
      }

      if (modelReplied && !conversational && decisionReply !== undefined && await finishUnavailable(step)) break;

      // The dish is in the cart but the model stopped talking instead of previewing: show the preview.
      if (modelReplied && decisionReply !== undefined && step < MAX_TOOL_STEPS && addedThisTurn()) {
        previewNext = true;
        continue;
      }

      // An allergen answer must come from the catalog. Without any lookup this turn it is general
      // knowledge ("medu vada does not contain peanuts", seen live): look it up, or say so.
      if (modelReplied && decisionReply !== undefined && isAllergenAnswer(plannerMessage, decisionReply) &&
          !traces.some((t) => !t.isError && (t.tool === 'search_restaurants' || t.tool === 'get_menu'))) {
        if (!sentBackAllergenAnswer && step < MAX_TOOL_STEPS) {
          sentBackAllergenAnswer = true;
          stepResults.push({ tool: 'get_menu', isError: true, data: {
            error_code: 'LOOKUP_REQUIRED',
            message: 'Allergen questions may only be answered from the allergens recorded in the catalog. Nothing was looked up in this turn.',
            next_step: 'Search for the dish (get_menu also lists dishes blocked for this user), then say what the catalog lists for it and where. Do not use general knowledge about recipes and do not call a dish safe.',
          } });
          continue;
        }
        decisionReply = ALLERGEN_LOOKUP_FALLBACK;
      }

      // No order exists, but the reply speaks of one ("your order is being prepared", seen live after a
      // preview): correct it once, then say plainly that nothing has been ordered.
      if (modelReplied && decisionReply !== undefined && !state.lastOrderId && claimsAnOrder(decisionReply)) {
        if (!sentBackOrderClaim && step < MAX_TOOL_STEPS) {
          sentBackOrderClaim = true;
          stepResults.push({ tool: 'track_order', isError: true, data: {
            error_code: 'NO_ORDER_EXISTS',
            message: 'No order has been placed in this conversation, so nothing was placed, prepared, delivered or cancelled.',
            next_step: 'Answer again without saying or implying that an order exists or was cancelled.',
          } });
          continue;
        }
        decisionReply = say(lang, 'Nothing has been ordered yet. You can say "preview order" to see your cart, or tell me what you would like.',
          'Abhi kuch order nahi hua hai. Cart dekhne ke liye "preview dikhao" likhiye, ya bataiye kya chahiye.', 'अभी कुछ ऑर्डर नहीं हुआ है। कार्ट देखने के लिए "प्रीव्यू दिखाओ" लिखिए, या बताइए क्या चाहिए।');
      }

      // The search already returned suitable dishes, but the model asks "what would you like?" with
      // no option in it (seen live). Send that back once; it may choose, or name the options it found.
      if (modelReplied && decisionReply !== undefined && !sentBackReask && step < MAX_TOOL_STEPS && !clarificationAnswered &&
          !traces.some(({ tool }) => !READ_ONLY_TOOLS.has(tool)) && isGenericReask(decisionReply, stepResults)) {
        sentBackReask = true;
        stepResults.push({ tool: 'search_restaurants', isError: true, data: {
          error_code: 'OPTIONS_ALREADY_FOUND',
          message: 'Your searches in this turn already returned open restaurants with dishes allowed for this user, so a general question about what they want is not needed.',
          next_step: 'If the user asked for food, choose the best match for their words from those results, add it and preview it (the user still has to confirm). If they were only browsing, name two or three of the options found.',
        } });
        continue;
      }

      // Prices the user sees in a conversational answer must come from the catalog, not the model.
      if ((conversational || answerOnly) && modelReplied && decisionReply !== undefined) {
        const wrong = unsupportedAmounts(decisionReply, {
          observations: stepResults, history: opts.history, message: opts.userMessage, known: [opts.profile.defaultBudget, state.spendCapInr],
        });
        if (wrong.length && !sentBackAmounts && step < MAX_TOOL_STEPS) {
          sentBackAmounts = true;
          stepResults.push({ tool: 'search_restaurants', isError: true, data: {
            error_code: 'PRICE_NOT_VERIFIED',
            message: `Your draft answer used ${wrong.map((n) => `₹${n}`).join(', ')}, which no tool result in this turn supports for that dish.`,
            next_step: 'Look the dishes up by name, then answer again using only prices from the results.',
          } });
          continue;
        }
        if (wrong.length) {
          decisionReply = optionsReply(stepResults, lang, opts.userMessage) ?? say(lang, "I couldn't confirm those prices in the catalog. Name a dish or a restaurant and I'll look up its current price.",
            'Yeh prices catalog mein confirm nahi ho paye. Dish ya restaurant ka naam bataiye, main sahi price dekh leta hoon.', 'ये दाम कैटलॉग में पक्के नहीं हो पाए। डिश या रेस्टोरेंट का नाम बताइए, मैं सही दाम देख लेता हूँ।');
        }
      }

      // "Let's see what's available for you!" with nothing after it, although the search is done.
      if (conversational && modelReplied && decisionReply !== undefined && isStalling(decisionReply, stepResults)) {
        if (!sentBackReask && step < MAX_TOOL_STEPS) {
          sentBackReask = true;
          answerOnly = true;
          continue;
        }
        decisionReply = optionsReply(stepResults, lang, opts.userMessage) ?? decisionReply;
      }

      // The user already answered one question. Another question is fine when it names real options;
      // otherwise the model is asked once more to choose, and then the options themselves are shown.
      if (clarificationAnswered && modelReplied && decisionReply !== undefined && /[?？]/u.test(decisionReply) &&
          !lastPreview && !lastOrder && !namesAnOption(decisionReply, stepResults)) {
        if (!sentBackReask && step < MAX_TOOL_STEPS) {
          sentBackReask = true;
          stepResults.push({ tool: 'search_restaurants', isError: true, data: {
            error_code: 'ALREADY_ANSWERED',
            message: 'The user has already answered a question in this conversation. Another general question does not help them.',
            next_step: 'Use what they said. Search if you have not, then choose the best match, add it and preview it, or name two or three specific dishes you found with their restaurants and prices.',
          } });
          continue;
        }
        decisionReply = optionsReply(stepResults, lang, opts.userMessage) ?? decisionReply;
      }

      if (decisionReply !== undefined && conversational) {
        // The answer is shown whole. A closing question here is conversation, not an order clarification.
        state.awaitingClarification = false;
        finalReply = decisionReply;
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      if (decisionReply !== undefined) {
        const question = /[?？]+/u.exec(decisionReply);
        if (question && !lastPreview && !lastOrder) {
          const end = question.index + question[0].length;
          if (clarificationAnswered && modelReplied) {
            finalReply = decisionReply;
            state.awaitingClarification = true;
            clarifyingQuestions = 1;
          } else {
            finalReply = decisionReply.slice(0, end);
            state.awaitingClarification = true;
            if (edit && /^which dish/i.test(decisionReply)) {
              state.pendingQuantity = extractQuantity(opts.userMessage) ?? undefined;
            }
            clarifyingQuestions = 1;
          }
        } else {
          finalReply = decisionReply;
        }
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      if (!decisionTool) break;

      if (fromModel) {
        const signature = `${decisionTool}:${JSON.stringify(decisionArgs, Object.keys(decisionArgs).sort())}`;
        if (READ_ONLY_TOOLS.has(decisionTool) && executedCalls.has(signature)) {
          // The model repeated a call it already made this turn (seen live: six identical searches).
          repeatedCalls++;
          if (conversational && !answerOnly && step < MAX_TOOL_STEPS) {
            // It has the facts and keeps asking for them: take the tools away so it answers the question.
            answerOnly = true;
            continue;
          }
          if (repeatedCalls >= 2) {
            const list = conversational ? optionsReply(stepResults, lang, opts.userMessage) : null;
            if (list) {
              state.awaitingClarification = false;
              finalReply = list;
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
            if (!conversational && await finishUnavailable(step)) break;
            if (step < MAX_TOOL_STEPS && addedThisTurn()) {
              previewNext = true;
              continue;
            }
            const changed = traces.some((t) => t.tool === 'add_to_cart' && !t.isError) ? cartReply(lastCart, lang) : null;
            if (changed) {
              finalReply = changed;
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
            // Only the cart was read: say what is in it instead of "I couldn't complete that".
            const status = traces.length && traces.every((t) => t.tool === 'view_cart') ? cartStatusReply(lastCart, lang) : null;
            if (status) {
              state.awaitingClarification = false;
              finalReply = status;
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
            // Before any fixed sentence, let the model say in its own words what it found or did not find.
            if (!answerOnly && step < MAX_TOOL_STEPS && !isAllergenQuestion(plannerMessage)) {
              answerOnly = true;
              continue;
            }
            finalReply = !traces.some((t) => t.tool === 'search_restaurants' || t.tool === 'get_menu')
              ? say(lang, "I couldn't complete that. Could you tell me in a few words what you'd like me to do?", 'Yeh nahi ho paya. Thode shabdon mein bataiye kya karna hai?', 'यह नहीं हो पाया। थोड़े शब्दों में बताइए क्या करना है?')
              : isAllergenQuestion(plannerMessage) ? ALLERGEN_NOT_FOUND
              : say(lang, `I couldn't find a match for that within your profile's restrictions in ${opts.profile.city}. Would you like to try a different dish, cuisine or budget?`,
                `${opts.profile.city} mein aapki profile ke hisaab se yeh nahi mila. Koi aur dish, cuisine ya budget try karein?`, `${opts.profile.city} में आपकी प्रोफ़ाइल के हिसाब से यह नहीं मिला। कोई और डिश, क्विज़ीन या बजट देखें?`);
            state.awaitingClarification = true;
            clarifyingQuestions = 1;
            opts.onEvent?.({ type: 'text_delta', text: finalReply });
            break;
          }
          stepResults.push({ tool: decisionTool, isError: true, data: {
            error_code: 'REPEATED_CALL',
            message: 'This exact call was already made in this turn and its result is above.',
            next_step: 'Change the filters (for example drop query or cuisine; diet and allergens are applied from the profile automatically) or answer the user.',
          } });
          continue;
        }
        if ((conversational || isHandsOff(opts.userMessage)) && ['add_to_cart', 'preview_order', 'place_order', 'cancel_order'].includes(decisionTool) &&
            !(decisionTool === 'preview_order' && !isHandsOff(opts.userMessage))) {
          // A question, or "just looking", never changes anything (seen live: "I've got ₹150, any ideas? Just browsing" filled the cart).
          stepResults.push({ tool: decisionTool, isError: true, data: {
            error_code: 'NOT_ASKED_TO_ORDER',
            message: 'The user asked a question or said they do not want anything added or ordered now. Nothing was changed.',
            next_step: 'Answer their question from the results you have. You may offer to add something, but do not do it now.',
          } });
          answerOnly = traces.some((t) => READ_ONLY_TOOLS.has(t.tool) && !t.isError);
          continue;
        }
        if (decisionTool === 'add_to_cart' && decisionArgs.replace_cart && !replaceAgreed) {
          const { replace_cart: _unasked, ...rest } = decisionArgs;
          void _unasked;
          decisionArgs = rest;
        }
        if (decisionTool === 'add_to_cart' && decisionArgs.mode !== 'increment') {
          // The same edit again changes nothing: the cart is as asked, so show it.
          const edit = JSON.stringify([decisionArgs.dish_id, decisionArgs.quantity, decisionArgs.replace_dish_id]);
          if (doneEdits.has(edit) && lastCart) {
            previewNext = true;
            continue;
          }
          if (decisionArgs.quantity === 1 && !decisionArgs.replace_dish_id && !/\b(?:and|aur|plus)\b|,/.test(toRoman(plannerMessage))) {
            // The user gave one portion count and the model sent 1 (seen live: "8 Urban Point 115 wala ...").
            const portions = statedPortions(plannerMessage, opts.profile.city);
            if (portions && portions > 1) decisionArgs = { ...decisionArgs, quantity: portions };
          }
        }
        if (decisionTool === 'add_to_cart' && Number(decisionArgs.quantity ?? 1) > 0) {
          const dish = findObservedDish(stepResults, String(decisionArgs.dish_id ?? ''));
          if (!dish) {
            // Only dishes a tool returned this turn can be added; a guessed ID goes back as an error.
            stepResults.push({ tool: decisionTool, isError: true, data: {
              error_code: 'DISH_NOT_CHECKED',
              message: `Dish ${String(decisionArgs.dish_id ?? '')} was not returned by get_menu, search_restaurants or view_cart in this turn.`,
              next_step: 'Call get_menu for the restaurant and pick a dish from that menu.',
            } });
            continue;
          }
          if (dish.source !== 'cart' && !dish.eligible) {
            // The server already said no for this user (allergen, diet, missing data, unavailable,
            // closed). It is never offered or sent; the model is told why and must pick again.
            stepResults.push({ tool: decisionTool, isError: true, data: {
              error_code: 'DISH_NOT_ALLOWED',
              message: `${dish.name} cannot be added for this user: ${dish.ineligibleReasons.join('; ') || 'not allowed for this profile'}.`,
              next_step: 'Pick a dish with allowed_for_you: true from get_menu, or tell the user no suitable option was found.',
            } });
            continue;
          }
          // The server checks the saved profile only, so an allergen ruled out in this message
          // ("something spicy without peanuts") is checked here. Missing allergen data fails closed.
          const stated = [...new Set([...statedAllergens(plannerMessage), ...(state.avoidAllergens ?? [])])];
          if (dish.source !== 'cart' && stated.length && (dish.allergens === null || dish.allergens.some((a) => stated.includes(a)))) {
            stepResults.push({ tool: decisionTool, isError: true, data: {
              error_code: 'DISH_NOT_ALLOWED',
              message: `${dish.name} cannot be added: this request rules out ${stated.join(', ').replace(/_/g, ' ')}, and the catalog lists its allergens as ${dish.allergens?.join(', ') ?? 'unknown'}.`,
              next_step: 'Pick a dish whose listed allergens avoid these, or tell the user no suitable option was found.',
            } });
            continue;
          }
          // Same for a diet named only in the message: a non-veg profile asking for a "vegetarian
          // dinner" or "Jain-friendly meal" must not get a dish the catalog marks otherwise.
          const statedDiet = dish.source !== 'cart' ? dietConflict(withoutRestrictions(plannerMessage), dish) : null;
          if (statedDiet) {
            stepResults.push({ tool: decisionTool, isError: true, data: {
              error_code: 'DISH_NOT_ALLOWED',
              message: `${dish.name} cannot be added: this request asks for ${statedDiet} food and the catalog does not mark this dish as ${statedDiet}.`,
              next_step: statedDiet === 'Jain' ? 'Pick a dish with is_jain: true, or tell the user no suitable option was found.' : 'Pick a dish with veg_type "veg", or tell the user no suitable option was found.',
            } });
            continue;
          }
          if (dish.source !== 'cart') {
            const venue = requestedRestaurant(plannerMessage, opts.profile.city);
            const named = checkRequestedTarget(venue ? plannerMessage.replace(venue, '') : plannerMessage, dish, opts.profile);
            if (venue && !isPlace(dish.restaurant_name ?? undefined, venue)) {
              if (await finishUnavailable(step)) break;
              finalReply = say(lang, `I couldn't verify a match at ${venue}. Would you like to choose another restaurant?`, `${venue} par yeh nahi mila. Koi aur restaurant dekhein?`, `${venue} पर यह नहीं मिला। कोई और रेस्टोरेंट देखें?`);
              state.awaitingClarification = true;
              clarifyingQuestions = 1;
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
            // A dish already in the cart is being edited, so its name need not cover every word of the message.
            const check = !named.ok && state.cartDishIds?.includes(dish.id) ? { ...named, ok: true } : named;
            const offerTotal = (dish.price_inr ?? 0) * Math.max(1, Math.floor(Number(decisionArgs.quantity ?? 1)));
            if (!check.ok && state.spendCapInr && offerTotal > state.spendCapInr) {
              // Never offer an alternative that alone breaks the user's stated limit.
              stepResults.push({ tool: decisionTool, isError: true, data: {
                error_code: 'BUDGET_EXCEEDED',
                message: `${dish.name} costs ₹${offerTotal}, over the user's ₹${state.spendCapInr} limit.`,
                next_step: 'Pick a cheaper dish or tell the user.',
              } });
              continue;
            }
            // The named dish is in the results already ("lemon rice too" while the model re-adds the idlis).
            const better = named.ok || mismatched.has(dish.id) ? undefined : observedDishIds(stepResults).map((id) => findObservedDish(stepResults, id))
              .find((d) => d && d.source !== 'cart' && d.eligible && (!venue || isPlace(d.restaurant_name ?? undefined, venue)) && checkRequestedTarget(venue ? plannerMessage.replace(venue, '') : plannerMessage, d, opts.profile).ok &&
                !(d.allergens === null || d.allergens.some((a) => stated.includes(a))));
            if (better) {
              mismatched.add(dish.id);
              stepResults.push({ tool: decisionTool, isError: true, data: {
                error_code: 'DIFFERENT_DISH',
                message: `The user asked for ${better.name}, not ${dish.name}.`,
                next_step: `Add ${better.id} (${better.name}, ₹${better.price_inr}) in the quantity they asked for.`,
              } });
              continue;
            }
            if (!check.ok) {
              // Not what the user named (e.g. Kung Pao Chicken for "egg fried rice"): offer, don't add.
              const quantity = Math.max(1, Math.floor(Number(decisionArgs.quantity ?? 1)));
              finalReply = alternativeOffer(plannerMessage, dish, check, quantity, [...new Set([...opts.profile.allergens, ...stated])], lang);
              state.pendingAlternative = { dishId: dish.id, quantity, total: (dish.price_inr ?? 0) * quantity, filters: {}, jain: false };
              state.awaitingClarification = true;
              clarifyingQuestions = 1;
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
          }
        }
      }

      // CODE-LEVEL confirmation gate BEFORE dispatching place_order to /mcp
      if (decisionTool === 'place_order') {
        const gate = evaluatePlaceOrderGate({
          previewShownInPriorTurn: Boolean(confirming && step === 1 && decisionArgs.confirmation_id === confirming),
          latestUserMessage: opts.userMessage,
          requiresHighValueAck: Boolean(state.previewRequiresHighValueAck),
          highValueTotalInr: state.previewTotalInr ?? 0,
          highValueAskedInPriorTurn: Boolean(state.highValueAskedInPriorTurn),
          language: lang,
          requestedHighValueAck: decisionArgs.high_value_ack === true,
        });
        if (!gate.allow) {
          gateBlocked = gate.reasonCode;
          if (gate.reasonCode === 'HIGH_VALUE_RECONFIRM_REQUIRED') {
            state.highValueAskedInPriorTurn = true;
          }
          finalReply = gate.message;
          opts.onEvent?.({ type: 'text_delta', text: finalReply });
          break;
        }
      }

      // Code-level spending cap: the server rejects any edit, preview or order above it.
      if (state.spendCapInr && CAP_AWARE_TOOLS.has(decisionTool)) {
        decisionArgs = { ...decisionArgs, max_total_inr: state.spendCapInr };
      } else if (fromModel && 'max_total_inr' in decisionArgs) {
        // Only the user sets a limit. The model once sent the saved ₹500 budget as one, and the user
        // was told an order "exceeds your limit". Limits stored on the server still apply.
        decisionArgs = Object.fromEntries(Object.entries(decisionArgs).filter(([k]) => k !== 'max_total_inr'));
      }

      opts.onEvent?.({ type: 'tool_start', step, tool: decisionTool, args: decisionArgs });
      const res = await mcp.callTool(decisionTool, decisionArgs);

      const entry: ToolTraceEntry = {
        step,
        tool: decisionTool,
        args: decisionArgs,
        isError: res.isError,
        durationMs: res.durationMs,
        summary: summarizeToolResult(decisionTool, res.isError, res.data),
        result: res.data,
      };
      traces.push(entry);
      stepResults.push({ tool: decisionTool, isError: res.isError, data: res.data });
      executedCalls.add(`${decisionTool}:${JSON.stringify(decisionArgs, Object.keys(decisionArgs).sort())}`);
      if (CLARIFICATION_ACTIONS.has(decisionTool)) state.awaitingClarification = false;
      opts.onEvent?.({ type: 'tool_result', entry });

      // Over the stated limit: the cart was left unchanged, approval is retired, ask ONE question.
      if (res.isError && (res.data as { error_code?: string })?.error_code === 'BUDGET_EXCEEDED') {
        const error = res.data as { message?: string };
        const cap = state.spendCapInr ? `₹${state.spendCapInr} ` : '';
        const attempted = /₹\d+(?:,\d+)*/.exec(error.message ?? '')?.[0];
        finalReply = say(lang, `${error.message ?? 'That would go over your spending limit.'} ` +
          `Should I keep the cart as it is, look for a cheaper option, or raise your ${cap}limit?`,
        `Isse total ${attempted ?? 'zyada'} ho jayega, jo aapki ${cap}limit se zyada hai. Cart mein kuch nahi badla. Aise hi rakhun, kuch sasta dekhun, ya limit badhani hai?`,
        `इससे कुल ${attempted ?? 'ज़्यादा'} हो जाएगा, जो आपकी ${cap}सीमा से ज़्यादा है। कार्ट में कुछ नहीं बदला। ऐसे ही रखूँ, कुछ सस्ता देखूँ, या सीमा बढ़ानी है?`);
        state.previewConfirmationId = null;
        state.previewShownInPriorTurn = false;
        state.highValueAskedInPriorTurn = false;
        state.awaitingClarification = true;
        clarifyingQuestions = Math.max(clarifyingQuestions, 1);
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      if (fromModel && res.isError && (res.data as { error_code?: string })?.error_code === 'DIFFERENT_RESTAURANT_IN_CART') {
        const dish = findObservedDish(stepResults, String(decisionArgs.dish_id ?? ''));
        const current = await mcp.callTool('view_cart', {});
        traces.push({ step, tool: 'view_cart', args: {}, isError: current.isError, durationMs: current.durationMs, summary: summarizeToolResult('view_cart', current.isError, current.data), result: current.data });
        const cart = current.isError ? null : current.data as CartSummary;
        if (dish && cart?.items?.length) {
          const quantity = Math.max(1, Math.floor(Number(decisionArgs.quantity ?? 1)));
          const total = (dish.price_inr ?? 0) * quantity;
          const from = cart.restaurant_name ?? '';
          const added = `${quantity}× ${dish.name}${dish.restaurant_name ? ` (${dish.restaurant_name})` : ''}`;
          finalReply = say(lang, `Your cart has ${cartItems(cart)}${cart.restaurant_name ? ` from ${cart.restaurant_name}` : ''}, and one order can come from only one restaurant. ` +
            `Should I clear it and add ${quantity}× ${dish.name}${dish.restaurant_name ? ` from ${dish.restaurant_name}` : ''} for ₹${total} instead?`,
          `Cart mein ${from} ka ${cartItems(cart)} hai, aur ek order ek hi restaurant se ho sakta hai. Use hatakar ${added} ₹${total} mein add kar doon?`,
          `कार्ट में ${from} का ${cartItems(cart)} है, और एक ऑर्डर एक ही रेस्टोरेंट से हो सकता है। उसे हटाकर ${added} ₹${total} में जोड़ दूँ?`);
          state.pendingAlternative = { dishId: dish.id, quantity, total, filters: {}, jain: false, replaceCart: true };
          state.awaitingClarification = true;
          clarifyingQuestions = 1;
          opts.onEvent?.({ type: 'text_delta', text: finalReply });
          break;
        }
      }

      if (usualItems?.length && decisionTool === 'add_to_cart' && res.isError) {
        const error = res.data as { message?: string };
        finalReply = `${error.message ?? 'Your usual could not be added.'} ${step === 1 ? 'Your cart was not changed.' : 'The items before it are in your cart.'}`;
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      if (acceptingAlternative && step === 1 && res.isError) {
        const error = res.data as { message?: string };
        finalReply = `${error.message ?? 'That alternative could not be added.'} Your cart was not changed.`;
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      // Tracking and cancellation are answered from the tool result itself (seen live: the model
      // repeated track_order until the turn ended with an unrelated "couldn't find a match").
      if ((fromModel || direct) && (decisionTool === 'cancel_order' || (decisionTool === 'track_order' && !/\bcancel/i.test(opts.userMessage)))) {
        finalReply = orderStatusReply(res.isError, res.data, lang);
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      // Checkout results are rendered directly from MCP. The model never
      // needs to reconstruct an opaque ID from conversational history.
      if (res.isError && (decisionTool === 'place_order' || decisionTool === 'preview_order')) {
        const error = res.data as { message?: string; next_step?: string };
        const empty = (res.data as { error_code?: string }).error_code === 'CART_EMPTY';
        finalReply = empty && !useMock ? cartStatusReply({ items: [] }, lang)! : [error.message, error.next_step].filter(Boolean).join(' ') || 'Checkout failed. Please preview your cart again.';
        state.previewConfirmationId = null;
        state.previewShownInPriorTurn = false;
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
        break;
      }

      if (!res.isError) {
        if (decisionTool === 'get_menu') {
          const m = res.data as { restaurant?: { id: string; name: string } };
          if (m?.restaurant) {
            state.lastRestaurantId = m.restaurant.id;
            state.lastRestaurantName = m.restaurant.name;
          }
        } else if (decisionTool === 'add_to_cart' || decisionTool === 'view_cart') {
          lastCart = res.data;
          opts.onEvent?.({ type: 'cart_update', cart: lastCart });
          const c = res.data as {
            restaurant_id?: string | null;
            restaurant_name?: string | null;
            items?: Array<{ dish_id: string; dish_name: string; quantity: number }>;
          };
          if (c?.restaurant_id) state.lastRestaurantId = c.restaurant_id;
          if (c?.restaurant_name) state.lastRestaurantName = c.restaurant_name;
          const first = c.items?.length === 1 ? c.items[0] : undefined;
          state.lastAddedDishId = null;
          state.lastAddedDishName = null;
          state.lastAddedQuantity = null;
          state.cartDishIds = (c.items ?? []).map((i) => i.dish_id);
          if (decisionTool === 'add_to_cart') doneEdits.add(JSON.stringify([decisionArgs.dish_id, decisionArgs.quantity, decisionArgs.replace_dish_id]));
          if (first) {
            state.lastAddedDishId = first.dish_id;
            state.lastAddedDishName = first.dish_name;
            state.lastAddedQuantity = first.quantity;
          }
        } else if (decisionTool === 'preview_order') {
          // An allergy stated in chat is not on the server profile, so check the previewed cart against it
          // before offering to order (a dish may have been added before the allergy was mentioned).
          if (!useMock && state.avoidAllergens?.length) {
            const pv = res.data as { restaurant_id?: string; items?: Array<{ dish_id: string; dish_name: string }> };
            const menu = pv.restaurant_id ? await mcp.callTool('get_menu', { restaurant_id: pv.restaurant_id }) : null;
            const rows = new Map(((menu && !menu.isError ? menu.data as { dishes?: Array<{ id: string; allergens?: string[] | null }> } : null)?.dishes ?? []).map((d) => [d.id, d]));
            const unsafe = (pv.items ?? []).filter((i) => { const a = rows.get(i.dish_id)?.allergens; return !a || a.some((x) => state.avoidAllergens!.includes(x)); });
            if (unsafe.length) {
              const names = unsafe.map((i) => i.dish_name).join(', '); const why = state.avoidAllergens.join(', ').replace(/_/g, ' ');
              state.previewConfirmationId = null;
              state.previewShownInPriorTurn = false;
              state.awaitingClarification = true;
              clarifyingQuestions = Math.max(clarifyingQuestions, 1);
              finalReply = say(lang, `I can't check this out yet: ${names} doesn't fit the ${why} allergy you mentioned. Nothing has been ordered. Should I remove it or find a replacement?`,
                `Yeh order abhi nahi kar sakta: ${names} aapki batayi ${why} allergy ke hisaab se theek nahi hai. Kuch order nahi hua. Ise hata doon ya kuch aur dhoondhoon?`,
                `यह ऑर्डर अभी नहीं कर सकता: ${names} आपकी बताई ${why} एलर्जी के हिसाब से ठीक नहीं है। कुछ ऑर्डर नहीं हुआ। इसे हटा दूँ या कुछ और ढूँढूँ?`);
              opts.onEvent?.({ type: 'text_delta', text: finalReply });
              break;
            }
          }
          lastPreview = res.data;
          opts.onEvent?.({ type: 'preview_shown', preview: lastPreview });
          const p = res.data as {
            confirmation_id?: string;
            total_inr?: number;
            safety_receipt?: { requires_high_value_ack?: boolean };
          };
          state.previewConfirmationId = p?.confirmation_id ?? null;
          state.previewTotalInr = p?.total_inr ?? null;
          state.previewRequiresHighValueAck = Boolean(p?.safety_receipt?.requires_high_value_ack);
          state.highValueAskedInPriorTurn = false;
          state.awaitingClarification = false;
          finalReply = formatPreviewReply(res.data as PreviewReplyInput, lang);
          opts.onEvent?.({ type: 'text_delta', text: finalReply });
          break;
        } else if (decisionTool === 'place_order') {
          lastOrder = res.data;
          opts.onEvent?.({ type: 'order_placed', order: lastOrder });
          const o = res.data as { order_id: string; restaurant_name: string; total_inr: number; eta_minutes: number };
          if (o?.order_id) state.lastOrderId = o.order_id;
          state.previewConfirmationId = null;
          state.previewShownInPriorTurn = false;
          state.highValueAskedInPriorTurn = false;
          state.lastAddedDishId = null;
          state.cartDishIds = [];
          state.awaitingClarification = false;
          state.spendCapInr = null;
          finalReply = say(lang, `Order **${o.order_id}** placed with ${o.restaurant_name} for **₹${o.total_inr}**. ETA ~${o.eta_minutes} min.`,
            `Ho gaya! Order **${o.order_id}** ${o.restaurant_name} par place ho gaya hai, total **₹${o.total_inr}**. Lagbhag ${o.eta_minutes} min mein pahunchega.`,
            `हो गया! ऑर्डर **${o.order_id}** ${o.restaurant_name} को दे दिया गया है, कुल **₹${o.total_inr}**। लगभग ${o.eta_minutes} मिनट में पहुँचेगा।`);
          opts.onEvent?.({ type: 'text_delta', text: finalReply });
          break;
        }
      }
    }

    if (!finalReply && conversational) {
      const list = optionsReply(stepResults, lang, opts.userMessage);
      if (list) {
        finalReply = list;
        opts.onEvent?.({ type: 'text_delta', text: finalReply });
      }
    }
    if (!finalReply && !useMock && !conversational) await finishUnavailable(MAX_TOOL_STEPS + 1);
    if (!finalReply) {
      finalReply = say(lang, 'I reached the step limit for this turn. Please tell me the next step (for example, pick a specific dish or say "preview order").',
        'Is baar yeh poora nahi ho paya. Ek dish ka naam bataiye ya "preview dikhao" likhiye.', 'इस बार यह पूरा नहीं हो पाया। एक डिश का नाम बताइए या "प्रीव्यू दिखाओ" लिखिए।');
      opts.onEvent?.({ type: 'text_delta', text: finalReply });
    }

    // Ensure BOTH live and mock modes persist previewShownInPriorTurn after showing a preview
    // so the user's affirmative in the next turn passes the code-level confirmation gate.
    if (lastPreview && !lastOrder) {
      state.previewShownInPriorTurn = true;
    }
  } finally {
    await mcp.close();
  }

  const latencyMs = Date.now() - startMs;
  const modelUsage = scope === 'prod' ? capacity?.usage() : undefined;

  const result: AgentTurnResult = {
    clarifyingQuestions,
    reply: finalReply,
    provider,
    model,
    traces,
    toolCalls: traces.length,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
    latencyMs,
    state,
    cart: lastCart,
    preview: lastPreview,
    order: lastOrder,
    gateBlocked,
    rateLimit429Count: modelUsage?.reduce((n, line) => n + line.rejected429, 0) ?? rateLimit429Count,
    llmCalls: modelUsage ? capacity?.attempts : llmCalls,
  };

  opts.onEvent?.({
    type: 'done',
    modelUsage,
    reply: finalReply,
    provider,
    model,
    toolCalls: traces.length,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
    latencyMs,
    state,
    traces,
  });

  return result;
}
