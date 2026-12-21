/**
 * What: Pure text/Hinglish extractors and preview formatter for the deterministic mock planner.
 * Why: Keeps regex parsing and stop-word lists separate from mock tool-routing logic.
 * Called by: src/agent/mock-provider.ts.
 */

const STOP_WORDS = new Set([
  'i', 'me', 'my', 'a', 'an', 'the', 'to', 'for', 'from', 'in', 'on', 'at', 'of', 'with', 'without',
  'no', 'not', 'and', 'or', 'is', 'are', 'was', 'be', 'want', 'would', 'like', 'need', 'find',
  'show', 'get', 'order', 'add', 'buy', 'give', 'tell', 'about', 'can', 'you', 'please', 'something',
  'meal', 'food', 'dinner', 'lunch', 'breakfast', 'dish', 'dishes', 'menu', 'restaurant', 'under',
  'below', 'less', 'than', 'rs', 'inr', '₹', 'budget', 'bengaluru', 'bangalore', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune',
  'spicy', 'mild', 'veg', 'vegetarian', 'jain', 'nonveg', 'eggetarian', 'peanut', 'peanuts', 'soy', 'soya',
  'groundnut', 'nut', 'nuts', 'tree', 'dairy', 'gluten', 'sesame', 'shellfish', 'free', 'allergy',
  'allergic', 'safe', 'ok', 'yes', 'confirm', 'two', 'three', 'make', 'it', 'swap', 'replace', 'office', 'light', 'nice',
  'minutes', 'minute', 'mins', 'min', 'whatever', 'they', 'recommend', 'recommended', 'arrive', 'delivered', 'delivery', 'arrives', 'arriving', 'within', 'that', 'am',
  'kuch', 'bhi', 'chahiye', 'kar', 'karo', 'karna', 'hai', 'mangwa', 'dikhao', 'haan', 'chalega', 'ek', 'do', 'teen', 'char', 'chaar', 'paanch',
]);

export function isHinglish(text: string): boolean {
  return /\b(?:kuch|chahiye|kar do|karna hai|mangwa|dikhao|haan|chalega|teekha|nahi|ruko|ek|do|teen)\b/i.test(text);
}

export function extractQuantity(text: string): number | null {
  const lower = text.toLowerCase();
  const wordMap: Record<string, number> = {
    one: 1, two: 2, double: 2, three: 3, four: 4, five: 5,
    ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5,
  };
  const m = lower.match(/\b(?:make it|qty|quantity|set to|order|get|for)\s+(\d+|one|two|double|three|four|five|ek|do|teen|char|chaar|paanch)\b/);
  if (m) {
    const val = wordMap[m[1]] ?? Number(m[1]);
    if (Number.isInteger(val) && val >= 1 && val <= 50) return val;
  }
  const hi = lower.match(/\b(\d+|ek|do|teen|char|chaar|paanch)\s+(?:kar do|karo|plate|bowl)\b/);
  if (hi) {
    const val = wordMap[hi[1]] ?? Number(hi[1]);
    if (Number.isInteger(val) && val >= 1 && val <= 50) return val;
  }
  const lead = lower.match(/\b(\d+)\s+(?:plates?|bowls?|thalis?|packs?|of)\b/);
  if (lead) return Math.min(50, Math.max(1, Number(lead[1])));
  return null;
}

export function extractSpice(text: string): 'mild' | 'medium' | 'spicy' | 'extra_spicy' | undefined {
  const lower = text.toLowerCase();
  if (/extra spicy|fiery|very spicy/.test(lower)) return 'extra_spicy';
  if (/mild|less spicy|not spicy/.test(lower)) return 'mild';
  if (/medium/.test(lower)) return 'medium';
  if (/spicy|hot|teekha/.test(lower)) return 'spicy';
  return undefined;
}

export function extractMaxEta(text: string): number | undefined {
  const deadline = text.match(/\b(?:in|within|under|less than)\s+(\d+)\s*(?:mins?|minutes?)\b/i);
  return deadline ? Number(deadline[1]) : undefined;
}

export function extractMaxPrice(text: string): number | undefined {
  const m = text.match(/(?:under|below|less than|<=|max)\s*[₹rs.]*\s*(\d+)\b(?!\s*(?:mins?|minutes?)\b)/i);
  if (m) return Number(m[1]);
  return undefined;
}

export function extractQueryTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\b(?:without|no|allergic to) eggs?\b|\begg[- ]free\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

export interface PreviewReplyInput {
  confirmation_id: string;
  restaurant_name: string;
  items: Array<{ dish_name: string; quantity: number; line_total_inr: number }>;
  subtotal_inr: number;
  total_inr: number;
  eta_minutes: number;
  safety_receipt: {
    within_profile_budget: boolean;
    profile_budget_inr: number;
    over_2000: boolean;
    requires_high_value_ack: boolean;
    warnings: string[];
  };
}

export function formatPreviewReply(preview: PreviewReplyInput): string {
  const lines = preview.items.map(
    (i) => `- ${i.quantity}× ${i.dish_name} (₹${i.line_total_inr})`,
  );
  const parts = [
    `Here is your order preview from **${preview.restaurant_name}** (ETA ~${preview.eta_minutes} min):`,
    ...lines,
    `Subtotal: ₹${preview.subtotal_inr} · **Total: ₹${preview.total_inr}**`,
    'Safety check: all items verified against your diet & allergen profile.',
  ];
  const warnings = preview.safety_receipt.warnings.filter(w => !w.includes('high_value_ack'));
  if (warnings.length > 0) {
    parts.push(`Warnings:\n${warnings.map((w) => `- ${w}`).join('\n')}`);
  }
  if (preview.safety_receipt.requires_high_value_ack) {
    parts.push(
      `This order exceeds ₹2,000. Reply **yes** to continue. I’ll ask once more before placing it.`,
    );
  } else {
    parts.push('Reply **"yes"** to place this order, or tell me any changes you want.');
  }
  return parts.join('\n');
}
