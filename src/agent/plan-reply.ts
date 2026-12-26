/**
 * What: Plain-text chat reply for a planner result (no model involved).
 * Why: The numbers come straight from the deterministic planner; the card shows the details.
 * Called by: src/app/api/chat/route.ts.
 */
import type { ProposeResponse } from '@/domain/plan-service';

const rupees = (paise: number) => `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;

export function formatPlanReply(res: ProposeResponse, unrecognized: string[]): string {
  const { result } = res;
  const extra = unrecognized.length ? ` I treated "${unrecognized.join('", "')}" as an exact allergen to avoid; check it in the form.` : '';
  if (result.ok && result.primary) {
    const p = result.primary;
    const lines = p.lines.map((l) => `${l.quantity}× ${l.name} (₹${l.unit_price_inr})`).join(', ');
    return `Here's a plan for **${p.portions} portions** from **${p.restaurant_name}**: ${lines}. `
      + `Total **₹${p.total_inr}**${p.remaining_inr !== null ? `, ₹${p.remaining_inr} under your cap` : ''}, about ${rupees(p.per_person_paise)} each, ETA ~${p.eta_minutes} min. `
      + `Every dish suits every diner. Nothing is in your cart yet: review the cart changes on the plan card to apply it.${extra}`;
  }
  const inf = result.infeasible!;
  if (inf.code === 'over_budget_proven') {
    return `That won't fit: ${inf.message} The cheapest safe option is ${inf.cheapest.lines.map((l) => `${l.quantity}× ${l.name}`).join(', ')} from ${inf.cheapest.restaurant_name} at ₹${inf.cheapest.total_inr}. `
      + `I won't relax anyone's diet or allergies; you can raise the cap or plan fewer portions on the card. Nothing was added.${extra}`;
  }
  return `${inf.message} Nothing was added to your cart. You can change the city, cuisine or time on the plan card.${extra}`;
}
