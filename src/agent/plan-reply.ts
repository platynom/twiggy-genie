/**
 * What: Plain-text chat reply for a planner result (no model involved).
 * Why: The numbers come straight from the deterministic planner; the card shows the details.
 * Called by: src/app/api/chat/route.ts.
 */
import { say, type ReplyLanguage } from './hindi';
import type { ProposeResponse } from '@/domain/plan-service';

const rupees = (paise: number) => `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;

export function formatPlanReply(res: ProposeResponse, unrecognized: string[], lang?: ReplyLanguage): string {
  const { result } = res;
  const extra = unrecognized.length ? ` I treated "${unrecognized.join('", "')}" as an exact allergen to avoid; check it in the form.` : '';
  if (result.ok && result.primary) {
    const p = result.primary;
    const lines = p.lines.map((l) => `${l.quantity}× ${l.name} (₹${l.unit_price_inr})`).join(', ');
    if (lang && lang !== 'en') {
      return say(lang, '', `**${p.portions} portions** ka plan, **${p.restaurant_name}** se: ${lines}. Total **₹${p.total_inr}**${p.remaining_inr !== null ? ` (limit se ₹${p.remaining_inr} kam)` : ''}, har ek ka lagbhag ${rupees(p.per_person_paise)}, ~${p.eta_minutes} min. `
        + `Har dish sabke liye theek hai. Cart mein abhi kuch nahi gaya: plan card dekhkar apply kijiye.`,
      `**${p.portions} पोर्शन** का प्लान, **${p.restaurant_name}** से: ${lines}। कुल **₹${p.total_inr}**${p.remaining_inr !== null ? ` (सीमा से ₹${p.remaining_inr} कम)` : ''}, हर एक का लगभग ${rupees(p.per_person_paise)}, ~${p.eta_minutes} मिनट। `
        + `हर डिश सबके लिए ठीक है। कार्ट में अभी कुछ नहीं गया: प्लान कार्ड देखकर लागू कीजिए।`) + extra;
    }
    return `Here's a plan for **${p.portions} portions** from **${p.restaurant_name}**: ${lines}. `
      + `Total **₹${p.total_inr}**${p.remaining_inr !== null ? `, ₹${p.remaining_inr} under your cap` : ''}, about ${rupees(p.per_person_paise)} each, ETA ~${p.eta_minutes} min. `
      + `Every dish suits every diner. Nothing is in your cart yet: review the cart changes on the plan card to apply it.${extra}`;
  }
  const inf = result.infeasible!;
  if (inf.code === 'over_budget_proven') {
    return `That won't fit: ${inf.message} The cheapest safe option is ${inf.cheapest.lines.map((l) => `${l.quantity}× ${l.name}`).join(', ')} from ${inf.cheapest.restaurant_name} at ₹${inf.cheapest.total_inr}. `
      + `I won't relax anyone's diet or allergies; you can raise the cap or plan fewer portions on the card. Nothing was added.${extra}`;
  }
  if (lang && lang !== 'en') {
    return say(lang, '', `In filters ke saath aisa koi plan nahi bana jo sabke liye theek ho. (${inf.message}) Cart mein kuch nahi gaya. Plan card par city, cuisine ya time badal sakte hain.`,
      `इन फ़िल्टर के साथ ऐसा कोई प्लान नहीं बना जो सबके लिए ठीक हो। (${inf.message}) कार्ट में कुछ नहीं गया। प्लान कार्ड पर शहर, क्विज़ीन या समय बदल सकते हैं।`) + extra;
  }
  return `${inf.message} Nothing was added to your cart. You can change the city, cuisine or time on the plan card.${extra}`;
}
