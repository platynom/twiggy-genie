import type { CartView } from '@/domain/cart';
import type { MenuDishView } from '@/domain/menu';
import { say, toRoman, type ReplyLanguage } from './hindi';
import { extractQuantity } from './mock-parsers';
import { foodWords, hasFoodWord } from './request-guards';

const REMOVE = /\b(?:remove|delete|drop|take (?:out|off)|take\b.*\b(?:out|off)|hata(?:o|na|do|dena)?|nikaal(?:o| do)?|nikal(?:o| do)?)\b/i;
const REMOVE_FILLER = new Set(`remove delete drop take out off the a an my from cart please pls it that this thi last one item hata hatao hatana hatado hatadena nikaal nikaalo nikal nikalo do de dena dedo yaar bhai isko usko ise use wo woh ye yeh ko se to
  toh actually and just now ab abhi order aakhri wala wali aur sirf bas karo kar me mein`.split(/\s+/));
const whichDish = (cart: CartView, lang?: ReplyLanguage) => {
  const names = cart.items.map((i) => i.dish_name).join(say(lang, ' or ', ' ya ', ' या '));
  return say(lang, `Which one do you mean: ${names}?`, `Kaunsi wali: ${names}?`, `कौन-सी वाली: ${names}?`);
};

type Action =
  | { kind: 'tool'; tool: string; args: Record<string, unknown> }
  | { kind: 'reply'; text: string };

// Resolve relative edits against the current MCP cart, including edits from other clients.
export function decideCartEdit(
  raw: string,
  results: Array<{ tool: string; isError: boolean; data: unknown }>,
  lang?: ReplyLanguage,
): Action | undefined {
  // "अच्छा दो कर दो", "arre 2 kar do ab", "actually make it three": the edit is what follows the filler.
  const message = toRoman(raw).trim().replace(/^(?:(?:achha|accha|acha|arre|are|ab|actually|ok|okay|haan|yes|no|nahi|wait|please|ruko|theek hai|chalo)\b[\s,.!]*)+/i, '').replace(/[.\s]+$/, '');
  const quantity = extractQuantity(message);
  const resize = quantity !== null && /^(?:make it|change qty|set quantity|(?:do|teen|ek|char|chaar|paanch|\d+) (?:kar ?do|kar dena|krdo|kr do|kardo)(?:\s+(?:ab|please|pls|na|bhai|yaar))*$|(?:qty|quantity) \d+)/i.test(message.trim());
  const swap = /\b(?:swap|replace|switch)\b/i.test(message) && /\b(?:less spicy|milder|mild)\b/i.test(message);
  const removeOne = /^(?:actually\s+)?remove one[.!\s]*$/i.test(message.trim());
  // "take the rice out", "chawal hata yaar, idli dono rehne de", "isko hata do"
  const clause = !removeOne && !swap ? message.split(/[.,;!?]/).find((c) => REMOVE.test(c)) : undefined;
  // "double one of those" with several dishes in the cart: which one?
  const pickOne = /\b(?:one of (?:those|them|these)|dono(?: me| mein)? se (?:kisi )?ek|in me se ek|inme se ek)\b/i.test(message);
  if (!resize && !swap && !removeOne && !clause && !pickOne) return;
  const last = results.at(-1);
  if (!last) return { kind: 'tool', tool: 'view_cart', args: {} };
  if (last.isError) {
    const error = last.data as { message?: string };
    return { kind: 'reply', text: error.message ?? say(lang, 'I could not update your cart.', 'Cart update nahi ho paya.', 'कार्ट अपडेट नहीं हो पाया।') };
  }
  if (last.tool === 'add_to_cart') {
    return (last.data as CartView).items.length
      ? { kind: 'tool', tool: 'preview_order', args: {} }
      : { kind: 'reply', text: say(lang, 'I removed the last portion. Your cart is empty.', 'Aakhri portion hata diya. Aapka cart khaali hai.', 'आख़िरी पोर्शन हटा दिया। आपका कार्ट खाली है।') };
  }

  const cart = results[0].data as CartView;
  if (!Array.isArray(cart.items)) return;
  if (clause) {
    const named = foodWords(clause).filter((w) => !REMOVE_FILLER.has(w)).map((w) => (w === 'chawal' ? 'rice' : w));
    const hits = cart.items.filter((item) => named.some((w) => hasFoodWord(foodWords(item.dish_name), w)));
    const target = hits.length === 1 ? hits[0] : !hits.length && /\blast (?:one|item)\b|\baakhri\b/i.test(clause) ? cart.items.at(-1)
      : !hits.length && !named.length && cart.items.length === 1 ? cart.items[0] : undefined;
    if (target) return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: target.dish_id, quantity: 0 } };
    if (hits.length > 1 || (!named.length && cart.items.length > 1)) return { kind: 'reply', text: whichDish(cart, lang) };
    return; // names something else: the model handles it
  }
  if (pickOne) return cart.items.length > 1 ? { kind: 'reply', text: whichDish(cart, lang) } : undefined;
  const reference = message.toLowerCase().match(/(?:swap|replace|switch)\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\b/)?.[1];
  const lines = reference && reference !== 'it'
    ? cart.items.filter((item) => item.dish_name.toLowerCase().includes(reference))
    : cart.items;
  if (lines.length !== 1) {
    return { kind: 'reply', text: cart.items.length ? say(lang, 'Which dish in your cart should I change?', 'Cart mein se kaunsi dish badalni hai?', 'कार्ट में से कौन-सी डिश बदलनी है?') : say(lang, 'Which dish would you like to order?', 'Kaunsi dish mangwani hai?', 'कौन-सी डिश मँगवानी है?') };
  }
  const line = lines[0];
  if (removeOne) {
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: line.dish_id, quantity: line.quantity - 1, mode: 'set' } };
  }
  if (resize) {
    return { kind: 'tool', tool: 'add_to_cart', args: { dish_id: line.dish_id, quantity, mode: 'set' } };
  }
  if (last.tool === 'view_cart') {
    return { kind: 'tool', tool: 'get_menu', args: { restaurant_id: cart.restaurant_id } };
  }
  const { dishes } = last.data as { dishes: MenuDishView[] };
  const original = dishes.find((dish) => dish.id === line.dish_id);
  const replacement = dishes.filter((dish) =>
    original && dish.allowed_for_you && dish.spice_level < original.spice_level &&
    !cart.items.some((item) => item.dish_id === dish.id),
  ).sort((a, b) => a.spice_level - b.spice_level || b.rating - a.rating || a.price_inr - b.price_inr)[0];
  if (!replacement) return { kind: 'reply', text: say(lang, 'This menu has no milder match for your profile. I kept your cart as it was.', 'Is menu mein aapki profile ke liye isse kam teekha kuch nahi hai. Cart waisa hi hai.', 'इस मेन्यू में आपकी प्रोफ़ाइल के लिए इससे कम तीखा कुछ नहीं है। कार्ट वैसा ही है।') };
  return {
    kind: 'tool', tool: 'add_to_cart',
    args: { replace_dish_id: line.dish_id, dish_id: replacement.id, quantity: line.quantity },
  };
}
