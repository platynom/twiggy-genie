/**
 * What: Shared UI interfaces and readable tool labels for the Genie chat page.
 * Why: Keeps chat state, message feed, and sidebar panels typed from one source.
 * Called by: src/app/chat/page.tsx, MessageFeed.tsx, ChatSidebars.tsx.
 */

import type { AssistantSawStep, PreviewEvidence } from '@/agent/evidence';
import type { MenuItem } from './DishPhoto';
import type { Diet } from './diet-switch';
export type { AssistantSawStep, PreviewEvidence };

export interface TraceEntry {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  isError: boolean;
  durationMs: number;
  summary: string;
}

export interface SafetyReceipt {
  all_items_diet_ok: boolean;
  all_items_allergen_ok: boolean;
  within_profile_budget: boolean;
  profile_budget_inr: number;
  over_2000: boolean;
  requires_high_value_ack: boolean;
  warnings: string[];
}

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'status';
  content: string;
  traces?: TraceEntry[];
  receipt?: SafetyReceipt;
  evidence?: PreviewEvidence | null;
  assistantSaw?: AssistantSawStep[] | null;
  withheldFlags?: Array<{ id: string; flags: string[] }>;
  meta?: string;
  /** Offers to change the saved diet; `original` is asked again after a yes. */
  dietOffer?: { target: Diet; original: string; asked: boolean };
  /** Dishes the user can order now, shown as tappable tiles. */
  dishes?: MenuItem[];
}

import type { BudgetSummary } from '@/domain/spend-limit';

export type { BudgetSummary };

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }>;
  subtotal_inr: number;
  total_inr: number;
  item_count: number;
  /** From GET /api/cart: which limit applies, computed by the server that enforces it. */
  budget?: BudgetSummary;
}

export interface OrderSummaryView {
  order_id: string;
  restaurant_name: string;
  status: string;
  total_inr: number;
  eta_minutes: number;
  minutes_remaining: number;
}

export interface UsualSuggestionView {
  restaurant_id: string;
  restaurant_name: string;
  is_open: boolean;
  order_count: number;
  items: Array<{ dish_id: string; dish_name: string; quantity: number; unit_price_inr: number }>;
}

export interface UntrustedDescriptionView {
  restaurant: string;
  text: string;
  flags: string[];
}

export const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Search Restaurants',
  get_menu: 'Inspect Menu & Guards',
  add_to_cart: 'Update Cart',
  view_cart: 'View Cart',
  preview_order: 'Preview & Safety Receipt',
  place_order: 'Place Order',
  track_order: 'Track Order',
  cancel_order: 'Cancel Order',
};
