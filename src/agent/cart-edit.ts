import type { CartView } from '@/domain/cart';
import type { MenuDishView } from '@/domain/menu';
import { extractQuantity } from './mock-parsers';

type Action =
  | { kind: 'tool'; tool: string; args: Record<string, unknown> }
  | { kind: 'reply'; text: string };

// Resolve relative edits against the current MCP cart, including edits from other clients.
export function decideCartEdit(
  message: string,
  results: Array<{ tool: string; isError: boolean; data: unknown }>,
): Action | undefined {
  const quantity = extractQuantity(message);
  const resize = quantity !== null && /^(?:make it|change qty|set quantity|(?:do|teen|ek|\d+) kar do)\b/i.test(message.trim());
  const swap = /\b(?:swap|replace|switch)\b/i.test(message) && /\b(?:less spicy|milder|mild)\b/i.test(message);
  const removeOne = /^(?:actually\s+)?remove one[.!\s]*$/i.test(message.trim());
  if (!resize && !swap && !removeOne) return;
  const last = results.at(-1);
  if (!last) return { kind: 'tool', tool: 'view_cart', args: {} };
  if (last.isError) {
    const error = last.data as { message?: string };
    return { kind: 'reply', text: error.message ?? 'I could not update your cart.' };
  }
  if (last.tool === 'add_to_cart') {
    return (last.data as CartView).items.length
      ? { kind: 'tool', tool: 'preview_order', args: {} }
      : { kind: 'reply', text: 'I removed the last portion. Your cart is empty.' };
  }

  const cart = results[0].data as CartView;
  const reference = message.toLowerCase().match(/(?:swap|replace|switch)\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\b/)?.[1];
  const lines = reference && reference !== 'it'
    ? cart.items.filter((item) => item.dish_name.toLowerCase().includes(reference))
    : cart.items;
  if (lines.length !== 1) {
    return { kind: 'reply', text: cart.items.length ? 'Which dish in your cart should I change?' : 'Which dish would you like to order?' };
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
  if (!replacement) return { kind: 'reply', text: 'This menu has no milder match for your profile. I kept your cart as it was.' };
  return {
    kind: 'tool', tool: 'add_to_cart',
    args: { replace_dish_id: line.dish_id, dish_id: replacement.id, quantity: line.quantity },
  };
}
