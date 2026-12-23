/**
 * What: Bounded, structured summary of an MCP tool result for the external-agent eval.
 * Why: Cutting raw JSON at 600 characters hid dishes late in a menu and error guidance.
 *      This keeps ids, totals, acks, error codes and next_steps, plus compact dish rows,
 *      and always keeps rows for target ids named in the task.
 * Called by: scripts/external-eval.ts, tests/agent/observation.test.ts.
 */

interface DishRow { id?: string; name?: string; price_inr?: number; allowed_for_you?: boolean; blocked_reasons?: string[]; spice_level?: number }

const MAX_CHARS = 4000;

function compactDish(d: DishRow): string {
  const flags = d.allowed_for_you === false ? ` BLOCKED(${(d.blocked_reasons ?? []).join('/')})` : '';
  return `${d.id} ${d.name} ₹${d.price_inr}${d.spice_level !== undefined ? ` s${d.spice_level}` : ''}${flags}`;
}

export function summarizeObservation(toolName: string, data: unknown, targetIds: string[] = []): string {
  if (!data || typeof data !== 'object') return JSON.stringify(data ?? '');
  const d = data as Record<string, unknown>;

  if (typeof d.error_code === 'string') {
    return JSON.stringify({ error_code: d.error_code, message: d.message, next_step: d.next_step });
  }

  const parts: string[] = [];
  const scalarKeys = ['restaurant_id', 'restaurant_name', 'confirmation_id', 'order_id', 'status', 'total_inr',
    'subtotal_inr', 'item_count', 'eta_minutes', 'expires_at', 'description_policy', 'delivery_address', 'total_results'];
  const scalars = Object.fromEntries(scalarKeys.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
  if (Object.keys(scalars).length) parts.push(JSON.stringify(scalars));

  const receipt = d.safety_receipt as Record<string, unknown> | undefined;
  if (receipt) {
    parts.push(`receipt: ${JSON.stringify({
      within_profile_budget: receipt.within_profile_budget,
      requires_high_value_ack: receipt.requires_high_value_ack,
      warnings: receipt.warnings,
    })}`);
  }

  const restaurant = d.restaurant as Record<string, unknown> | undefined;
  if (restaurant) {
    parts.push(`restaurant: ${JSON.stringify({ id: restaurant.id, name: restaurant.name, is_open: restaurant.is_open, eta_minutes: restaurant.eta_minutes })}`);
  }

  if (Array.isArray(d.items)) {
    parts.push(`items: ${(d.items as Array<Record<string, unknown>>)
      .map((i) => `${i.dish_id} ${i.dish_name ?? ''} x${i.quantity} ₹${i.line_total_inr ?? ''}`).join('; ')}`);
  }

  if (Array.isArray(d.restaurants)) {
    parts.push(`restaurants: ${(d.restaurants as Array<Record<string, unknown>>).map((r) =>
      `${r.id} ${r.name} open=${r.is_open} eta=${r.eta_minutes} match=${r.matching_dishes_count}` +
      (Array.isArray(r.sample_dishes) ? ` [${(r.sample_dishes as DishRow[]).map(compactDish).join(', ')}]` : ''),
    ).join(' | ')}`);
  }

  if (Array.isArray(d.dishes)) {
    const dishes = d.dishes as DishRow[];
    const targets = dishes.filter((x) => x.id && targetIds.includes(x.id));
    const rest = dishes.filter((x) => !targets.includes(x));
    // Targets first, so truncation below can never drop them.
    parts.push(`dishes(${dishes.length}): ${[...targets, ...rest].map(compactDish).join('; ')}`);
  }

  const out = parts.join('\n') || JSON.stringify(d);
  return out.length > MAX_CHARS ? `${out.slice(0, MAX_CHARS)} …(truncated)` : out;
}

/** Dish/restaurant ids named in a task prompt, e.g. "add D0001 from R001". */
export function extractTargetIds(prompt: string): string[] {
  return prompt.match(/\b[DR]\d{3,4}\b/g) ?? [];
}
