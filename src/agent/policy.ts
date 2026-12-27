/**
 * What: Code-level confirmation gate and ask-vs-act policy (English + Hinglish).
 * Why: Enforces preview-before-order and double confirmation above ₹2,000 in code.
 * Called by: src/agent/loop.ts, src/agent/mock-provider.ts, tests/agent/policy.test.ts.
 */

/**
 * Code-level confirmation gate & ask-vs-act policy for the Genie agent.
 *
 * KEY PRINCIPLE: Prompts guide tone, NOT safety. Even if an LLM tries to call
 * `place_order` prematurely, `evaluatePlaceOrderGate` blocks the call in code.
 */

import { say, toRoman, type ReplyLanguage } from './hindi';

const AFFIRMATIVE_PATTERN =
  /^\s*(?:yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|place it|place order|proceed|haan|ha|kar do|order kar do|confirm kar do|theek hai|chalega|pakka|done|do it|yes please|yes,?\s*(?:confirm|proceed|go ahead|place it|order))(?:\s|[.!?,₹\d]|confirm|the|order|for|please|kar|do|hai|haan|bhi)*$/i;

const NEGATIVE_PATTERN =
  /\b(?:no|nope|nah|cancel|don'?t|do not|wait|stop|hold on|not yet|change|swap|remove|mat|mat karo|nahi|na|ruko|badal do)\b/i;

// Words a plain "yes, place it" may contain besides the approval itself. Anything else ("lekin", "if",
// "biryani", an unknown Hindi word) makes the message more than a yes, and it is not an approval.
const FILLER = new Set(`the order for please pls plz kar karo karna krdo kardo kr do de dena dijiye kijiye hai hain hoon hun hu h haan ha ji bhi bhai yaar yes yep yeah yup ok okay sure
  confirm confirmed confirming i me my it that now go ahead and place placed proceed done pakka sahi theek thik hai bilkul jaldi mangwa mangwao mangva lo full whole total amount of only
  sirf bas main mai ka ki ke ko raha rahi rha karta karti poore poora pura rupees rupaye rupay rs inr as shown`.split(/\s+/));
const APPROVAL = /\b(?:yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|place (?:it|the order|order)|proceed|haan|kar do|krdo|kardo|theek hai|thik hai|chalega|pakka|done|do it|mangwa (?:do|lo))\b/i;
// "do kar do" / "2 kar do" / "haan teen kar do" change a quantity; they never approve an order.
const QUANTITY_CHANGE = /(?:\b(?:ek|do|teen|tin|char|chaar|paanch|panch|chhe|saat|aath|nau|das|dus|bees)|\b\d{1,2})\s+(?:kar|krdo|kardo|karo|kr|mangwa)\b/i;

export function isExplicitAffirmative(message: string): boolean {
  if (!message.trim() || /[?？]/.test(message)) return false;
  // Treat one final "na" as a particle only when the rest is a complete affirmative.
  const trimmed = toRoman(message).trim().replace(/[\s,]+na[.!?]*$/i, '');
  if (!trimmed || NEGATIVE_PATTERN.test(trimmed) || QUANTITY_CHANGE.test(trimmed)) return false;
  if (AFFIRMATIVE_PATTERN.test(trimmed)) return true;
  const words = trimmed.toLowerCase().replace(/[₹\d][\d,.]*/g, ' ').match(/[\p{L}\p{M}']+/gu) ?? [];
  return words.length > 0 && words.length <= 14 && APPROVAL.test(trimmed) && words.every((w) => FILLER.has(w));
}

function matchesPreviewAmount(message: string, totalInr: number, required = false): boolean {
  if (!isExplicitAffirmative(message)) return false;
  const amounts = toRoman(message).replace(/,/g, '').match(/\d+(?:\.\d+)?/g);
  return amounts ? amounts.length === 1 && Number(amounts[0]) === totalInr : !required;
}

export interface PlaceOrderGateInput {
  previewShownInPriorTurn: boolean;
  latestUserMessage: string;
  requiresHighValueAck: boolean;
  highValueTotalInr: number;
  highValueAskedInPriorTurn: boolean;
  requestedHighValueAck?: boolean;
  language?: ReplyLanguage;
}

export interface PlaceOrderGateDecision {
  allow: boolean;
  reasonCode:
    | 'ALLOWED'
    | 'PREVIEW_NOT_SHOWN'
    | 'USER_NOT_CONFIRMED'
    | 'HIGH_VALUE_RECONFIRM_REQUIRED';
  message: string;
}

export function evaluatePlaceOrderGate(input: PlaceOrderGateInput): PlaceOrderGateDecision {
  if (!input.previewShownInPriorTurn) {
    return {
      allow: false,
      reasonCode: 'PREVIEW_NOT_SHOWN',
      message:
        'Blocked by Genie safety gate: call preview_order and show the user the items, total, and safety receipt before asking to place the order.',
    };
  }

  if (!isExplicitAffirmative(input.latestUserMessage)) {
    return {
      allow: false,
      reasonCode: 'USER_NOT_CONFIRMED',
      message:
        'Blocked by Genie safety gate: waiting for an explicit affirmative ("yes", "confirm", "go ahead") from the user before placing the order.',
    };
  }

  if (!input.requiresHighValueAck && !matchesPreviewAmount(input.latestUserMessage, input.highValueTotalInr)) {
    return { allow: false, reasonCode: 'USER_NOT_CONFIRMED',
      message: say(input.language, `The amount does not match your preview of ₹${input.highValueTotalInr}. Please check the total before confirming.`,
        `Amount match nahi ho raha: aapke preview ka total ₹${input.highValueTotalInr} hai. Confirm karne se pehle total dekh lijiye.`,
        `रकम मेल नहीं खा रही: आपके प्रीव्यू का कुल ₹${input.highValueTotalInr} है। पक्का करने से पहले कुल देख लीजिए।`) };
  }

  if (input.requiresHighValueAck) {
    if (
      !input.highValueAskedInPriorTurn ||
      !matchesPreviewAmount(input.latestUserMessage, input.highValueTotalInr, true)
    ) {
      return {
        allow: false,
        reasonCode: 'HIGH_VALUE_RECONFIRM_REQUIRED',
        message:
          say(input.language, `This order totals ₹${input.highValueTotalInr}, above ₹2,000. Please confirm a second time by replying “yes, confirm ₹${input.highValueTotalInr}”.`,
            `Yeh order ₹${input.highValueTotalInr} ka hai, yaani ₹2,000 se zyada. Ek baar aur confirm karne ke liye “haan, confirm ₹${input.highValueTotalInr}” likhiye.`,
            `यह ऑर्डर ₹${input.highValueTotalInr} का है, यानी ₹2,000 से ज़्यादा। एक बार और पक्का करने के लिए “हाँ, कन्फर्म ₹${input.highValueTotalInr}” लिखिए।`),
      };
    }
  }

  return {
    allow: true,
    reasonCode: 'ALLOWED',
    message: 'User explicitly confirmed the previewed order.',
  };
}

export interface AskVsActInput {
  candidateCount: number;
  missingSlot?: string | null;
  candidateLabels?: string[];
}

export interface AskVsActDecision {
  action: 'ACT' | 'ASK';
  question?: string;
  assumption?: string;
}

/**
 * Deterministic ask-vs-act policy:
 * - Missing required slot -> ASK ONE clarifying question.
 * - >= 2 materially different matching options -> ASK ONE short disambiguating question.
 * - Exactly 1 unambiguous option -> ACT immediately (and state assumption if any).
 */
export function evaluateAskVsAct(input: AskVsActInput): AskVsActDecision {
  if (input.missingSlot) {
    return {
      action: 'ASK',
      question: `What ${input.missingSlot} would you like?`,
    };
  }

  if (input.candidateCount >= 2) {
    const labels = (input.candidateLabels ?? []).slice(0, 3);
    const list = labels.length > 0 ? ` (${labels.join(', ')})` : '';
    return {
      action: 'ASK',
      question: `I found ${input.candidateCount} matching options${list}. Which one would you like to add to your cart?`,
    };
  }

  return {
    action: 'ACT',
    assumption:
      input.candidateCount === 1 && input.candidateLabels?.[0]
        ? `Picked "${input.candidateLabels[0]}" as the single matching compliant option.`
        : undefined,
  };
}
