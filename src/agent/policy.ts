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

const AFFIRMATIVE_PATTERN =
  /^\s*(?:yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|place it|place order|proceed|haan|ha|kar do|order kar do|confirm kar do|theek hai|chalega|pakka|done|do it|yes please|yes,?\s*(?:confirm|proceed|go ahead|place it|order))(?:\s|[.!?,₹\d]|confirm|the|order|for|please|kar|do|hai|haan|bhi)*$/i;

const NEGATIVE_PATTERN =
  /\b(?:no|nope|nah|cancel|don'?t|do not|wait|stop|hold on|not yet|change|swap|remove|mat|mat karo|nahi|na|ruko|badal do)\b/i;

export function isExplicitAffirmative(message: string): boolean {
  // Treat one final "na" as a particle only when the rest is a complete affirmative.
  const trimmed = message.trim().replace(/[\s,]+na[.!?]*$/i, '');
  if (!trimmed) return false;
  if (NEGATIVE_PATTERN.test(trimmed)) return false;
  return AFFIRMATIVE_PATTERN.test(trimmed);
}

function isHighValueAffirmative(message: string, totalInr: number): boolean {
  if (!isExplicitAffirmative(message)) return false;
  const trimmed = message.trim().toLowerCase();
  // Accept explicit confirmation mentioning the amount OR a direct confirmation right after we asked about the >₹2,000 total.
  const digits = String(Math.round(totalInr));
  const formattedDigits = Math.round(totalInr).toLocaleString('en-IN').toLowerCase();
  if (trimmed.includes(digits) || trimmed.includes(formattedDigits)) return true;
  return /^(?:yes|confirm|confirmed|go ahead|proceed|yes please|yes,?\s*confirm|yes,?\s*place it|haan|kar do)[.!\s]*$/i.test(
    trimmed,
  );
}

export interface PlaceOrderGateInput {
  previewShownInPriorTurn: boolean;
  latestUserMessage: string;
  requiresHighValueAck: boolean;
  highValueTotalInr: number;
  highValueAskedInPriorTurn: boolean;
  requestedHighValueAck?: boolean;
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

  if (input.requiresHighValueAck) {
    if (
      !input.highValueAskedInPriorTurn ||
      !isHighValueAffirmative(input.latestUserMessage, input.highValueTotalInr)
    ) {
      return {
        allow: false,
        reasonCode: 'HIGH_VALUE_RECONFIRM_REQUIRED',
        message:
          `Blocked by Genie safety gate: order total ₹${input.highValueTotalInr} exceeds ₹2,000. ` +
          `Ask the user ONE explicit second confirmation mentioning the exact amount ₹${input.highValueTotalInr}.`,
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
