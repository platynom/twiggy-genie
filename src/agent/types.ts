/**
 * What: Shared TypeScript interfaces for Genie turns, session state, and SSE events.
 * Why: Keeps chat API, agent loop, and mock/live providers aligned on one contract.
 * Called by: src/agent/*, src/app/api/chat/route.ts.
 */

import type { ModelUsage } from './model-capacity';

export interface AgentMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentSessionState {
  /** User-stated spending cap for the current task; sent as max_total_inr. Cleared after an order. */
  spendCapInr?: number | null;
  awaitingClarification?: boolean;
  /** Allergies stated in this conversation, on top of the saved profile (which the server enforces). */
  avoidAllergens?: string[];
  /** Dishes in the cart after the last turn: naming one of them is an edit, not a new choice. */
  cartDishIds?: string[];
  /** Language of the conversation, for messages that carry none ("ok", "2"). */
  language?: 'en' | 'hinglish' | 'hi';
  pendingQuantity?: number;
  pendingAlternative?: {
    dishId: string;
    quantity: number;
    total: number;
    filters: Record<string, unknown>;
    jain: boolean;
    /** The offer clears a cart from another restaurant, so accepting it also accepts that. */
    replaceCart?: boolean;
  };
  previewConfirmationId?: string | null;
  previewTotalInr?: number | null;
  previewRequiresHighValueAck?: boolean;
  previewShownInPriorTurn?: boolean;
  highValueAskedInPriorTurn?: boolean;
  lastRestaurantId?: string | null;
  lastRestaurantName?: string | null;
  lastOrderId?: string | null;
  lastAddedDishId?: string | null;
  lastAddedDishName?: string | null;
  lastAddedQuantity?: number | null;
  candidateDishes?: Array<{ id: string; name: string; price_inr: number; spice_level: number }>;
  usualSuggestion?: {
    restaurant_id: string;
    restaurant_name: string;
    items: Array<{ dish_id: string; dish_name: string; quantity: number }>;
  } | null;
  timeOfDaySuggestions?: {
    slot: string;
    label: string;
    suggestions: Array<{
      dish_id: string;
      dish_name: string;
      restaurant_name: string;
      price_inr: number;
      eta_minutes: number;
    }>;
  } | null;
}

export interface ToolTraceEntry {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  isError: boolean;
  durationMs: number;
  summary: string;
  result?: unknown;
}

export type AgentEvent =
  | { type: 'tool_start'; step: number; tool: string; args: Record<string, unknown> }
  | { type: 'tool_result'; entry: ToolTraceEntry }
  | { type: 'text_delta'; text: string }
  | { type: 'state_update'; state: AgentSessionState }
  | { type: 'cart_update'; cart: unknown }
  | { type: 'preview_shown'; preview: unknown }
  | { type: 'order_placed'; order: unknown }
  | {
      type: 'done';
      modelUsage?: ModelUsage[];
      reply: string;
      provider: string;
      model: string;
      toolCalls: number;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      latencyMs: number;
      state: AgentSessionState;
      traces: ToolTraceEntry[];
    };

export interface UserProfileSummary {
  diet: string;
  allergens: string[];
  city: string;
  defaultBudget: number;
}

export interface AgentTurnResult {
  clarifyingQuestions: number;
  reply: string;
  provider: string;
  model: string;
  traces: ToolTraceEntry[];
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  state: AgentSessionState;
  cart?: unknown;
  preview?: unknown;
  order?: unknown;
  gateBlocked?: string | null;
  rateLimit429Count?: number;
  llmCalls?: number;
}
