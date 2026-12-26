/**
 * What: The user's explicit order spending limit, the strictest-hard-limit rule, and the budget
 *       summary the web cart shows.
 * Why: A limit the user states ("keep it under ₹400") is a hard rule. It used to live only in the
 *      browser's chat state, so the cart's own buttons, a refresh or another client could bypass it.
 *      It is now stored per user and enforced inside the same locked cart transaction as every
 *      edit, preview and order, together with any meal-plan or group cap (the strictest one binds).
 *      The profile's default budget stays a guide and never blocks anything.
 * Called by: src/domain/cart.ts, preview.ts, order.ts, plan-service.ts, groups.ts,
 *            src/app/api/chat/route.ts, src/app/api/cart/*.
 */
import { eq } from 'drizzle-orm';
import { spendLimits } from '@/db/schema';
import { parseSpendCap } from '@/agent/spend-cap';
import { loadCartConstraints, retireOutstandingPreviews, type CartConstraintsRow } from './cart-constraints';
import { DomainError } from './errors';
import { getNow, type DomainContext } from './types';

export type SpendLimitRow = typeof spendLimits.$inferSelect;
export type HardLimitSource = 'order_limit' | 'meal_plan' | 'group' | 'request';

export interface HardLimit {
  source: HardLimitSource;
  limit_inr: number;
  /** Short user-facing name, e.g. "order limit" or "meal-plan budget". */
  label: string;
}

export const MAX_LIMIT_INR = 1_000_000;

export async function loadSpendLimit(db: DomainContext['db'], userId: string): Promise<SpendLimitRow | null> {
  const [row] = await db.select().from(spendLimits).where(eq(spendLimits.userId, userId)).limit(1);
  return row ?? null;
}

/**
 * Store (or change) the user's order limit. Must run inside withCartTransaction so it serialises
 * with cart edits. A real change ends outstanding approvals: a preview made under a different limit
 * can never be confirmed. Re-stating the same amount changes nothing.
 */
export async function setSpendLimit(ctx: DomainContext, maxTotalInr: number): Promise<{ changed: boolean }> {
  if (!Number.isInteger(maxTotalInr) || maxTotalInr < 1 || maxTotalInr > MAX_LIMIT_INR) {
    throw new DomainError('INVALID_LIMIT', 'A spending limit must be a whole number of rupees.', 'State the limit in rupees, e.g. "under ₹400".', 400);
  }
  const prev = await loadSpendLimit(ctx.db, ctx.userId);
  if (prev?.maxTotalInr === maxTotalInr) return { changed: false };
  const now = getNow(ctx);
  await retireOutstandingPreviews(ctx);
  await ctx.db.insert(spendLimits).values({ userId: ctx.userId, maxTotalInr, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: spendLimits.userId, set: { maxTotalInr, updatedAt: now } });
  return { changed: true };
}

/** Remove only the order limit; an attached meal-plan or group cap is untouched. */
export async function clearSpendLimit(ctx: DomainContext): Promise<boolean> {
  const removed = await ctx.db.delete(spendLimits).where(eq(spendLimits.userId, ctx.userId)).returning({ id: spendLimits.userId });
  if (removed.length) await retireOutstandingPreviews(ctx);
  return removed.length > 0;
}

/**
 * Apply a limit stated in a chat message, using the same parser Genie uses. Called once per Genie
 * turn before the agent runs, so a limit stated alongside a rejected edit still sticks.
 */
export async function applyStatedSpendLimit(ctx: DomainContext, message: string): Promise<'set' | 'cleared' | 'none'> {
  const update = parseSpendCap(message);
  if (update.kind === 'none') return 'none';
  const { withCartTransaction } = await import('./cart');
  return withCartTransaction(ctx, async (locked) => {
    if (update.kind === 'clear') { await clearSpendLimit(locked); return 'cleared'; }
    await setSpendLimit(locked, Math.min(MAX_LIMIT_INR, Math.max(1, Math.floor(update.maxTotalInr))));
    return 'set';
  });
}

/** Every hard limit that applies right now. `requestCap` is a per-call max_total_inr (MCP arg). */
export function collectHardLimits(
  limit: SpendLimitRow | null, constraints: CartConstraintsRow | null, requestCap?: number | null,
): HardLimit[] {
  const out: HardLimit[] = [];
  if (limit) out.push({ source: 'order_limit', limit_inr: limit.maxTotalInr, label: 'order limit' });
  if (constraints?.capInr != null) {
    out.push(constraints.source === 'group'
      ? { source: 'group', limit_inr: constraints.capInr, label: 'group budget' }
      : { source: 'meal_plan', limit_inr: constraints.capInr, label: 'meal-plan budget' });
  }
  if (typeof requestCap === 'number' && Number.isFinite(requestCap)) out.push({ source: 'request', limit_inr: requestCap, label: 'stated limit' });
  return out;
}

/** The strictest applicable limit. Ties go to the user's own order limit (it is the one they can change in chat). */
export function bindingLimit(limits: HardLimit[]): HardLimit | null {
  const order: HardLimitSource[] = ['order_limit', 'request', 'meal_plan', 'group'];
  return limits.reduce<HardLimit | null>((best, l) => {
    if (!best || l.limit_inr < best.limit_inr) return l;
    if (l.limit_inr === best.limit_inr && order.indexOf(l.source) < order.indexOf(best.source)) return l;
    return best;
  }, null);
}

export async function loadHardLimits(ctx: DomainContext, requestCap?: number | null): Promise<HardLimit[]> {
  const [limit, constraints] = await Promise.all([loadSpendLimit(ctx.db, ctx.userId), loadCartConstraints(ctx.db, ctx.userId)]);
  return collectHardLimits(limit, constraints, requestCap);
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function recovery(b: HardLimit): string {
  if (b.source === 'order_limit') return `Tell the user the total and their ₹${b.limit_inr} order limit; offer a cheaper dish or a smaller quantity, or ask whether they want to raise or remove the limit. Do not change the cart until they answer.`;
  if (b.source === 'request') return `Tell the user the total and their ₹${b.limit_inr} limit, and ask whether to pick a cheaper dish, reduce the quantity, or raise the limit. Do not change the cart until they answer.`;
  return `Tell the user the total and the ₹${b.limit_inr} ${b.label}; offer a cheaper dish or fewer portions. Do not change the cart until they answer.`;
}

/**
 * Throws BUDGET_EXCEEDED when `totalInr` is over the strictest hard limit.
 * With `previousTotalInr`, a change that does not raise the total is always allowed, so a cart that
 * is already over a newly lowered limit can be reduced or emptied (recovery), never grown.
 */
export function assertWithinHardLimits(
  totalInr: number, limits: HardLimit[], what: string, opts?: { previousTotalInr?: number; changed?: string },
): void {
  const b = bindingLimit(limits);
  if (!b || totalInr <= b.limit_inr) return;
  if (opts?.previousTotalInr !== undefined && totalInr <= opts.previousTotalInr) return;
  const whose = b.source === 'request' ? "the user's limit" : `the ${b.label}`;
  throw new DomainError(
    'BUDGET_EXCEEDED',
    `${what} would bring the order to ${rupees(totalInr)}, which exceeds ${whose} of ${rupees(b.limit_inr)}. ${opts?.changed ?? 'Nothing was changed.'}`,
    recovery(b),
    422,
  );
}

/**
 * What the web cart shows about money. Computed on the server from the same rows that enforce the
 * limits, so the meter and the server can never disagree about which limit binds.
 */
export interface BudgetSummary {
  kind: 'hard' | 'guide' | 'none';
  /** Which limit the meter compares against. */
  source: HardLimitSource | 'default_budget' | null;
  label: string | null;
  limit_inr: number | null;
  total_inr: number;
  /** limit - total when within; 0 otherwise. */
  remaining_inr: number;
  /** total - limit when over; 0 otherwise. */
  over_inr: number;
  /** 0-100, for the progress bar. */
  percent: number;
  /** A hard limit is exceeded: preview and checkout are refused until the cart is reduced. */
  blocked: boolean;
  /** Every hard limit, strictest first, for a secondary line ("Meal-plan budget ₹1,600 also applies"). */
  hard_limits: Array<{ source: HardLimitSource; label: string; limit_inr: number }>;
  order_limit_inr: number | null;
  default_budget_inr: number | null;
}

const LABELS: Record<HardLimitSource, string> = { order_limit: 'Order limit', meal_plan: 'Meal-plan budget', group: 'Group budget', request: 'Stated limit' };

export function summarizeBudget(totalInr: number, limits: HardLimit[], defaultBudgetInr: number | null | undefined): BudgetSummary {
  const total = Number.isFinite(totalInr) && totalInr > 0 ? totalInr : 0;
  const sorted = [...limits].filter((l) => Number.isFinite(l.limit_inr) && l.limit_inr > 0)
    .sort((a, b) => a.limit_inr - b.limit_inr);
  const b = bindingLimit(sorted);
  const guide = typeof defaultBudgetInr === 'number' && Number.isFinite(defaultBudgetInr) && defaultBudgetInr > 0 ? defaultBudgetInr : null;
  const limit = b?.limit_inr ?? guide;
  const base = {
    total_inr: total,
    hard_limits: sorted.map((l) => ({ source: l.source, label: LABELS[l.source], limit_inr: l.limit_inr })),
    order_limit_inr: limits.find((l) => l.source === 'order_limit')?.limit_inr ?? null,
    default_budget_inr: guide,
  };
  if (limit === null) {
    return { ...base, kind: 'none', source: null, label: null, limit_inr: null, remaining_inr: 0, over_inr: 0, percent: 0, blocked: false };
  }
  const over = Math.max(0, total - limit);
  return {
    ...base,
    kind: b ? 'hard' : 'guide',
    source: b ? b.source : 'default_budget',
    label: b ? LABELS[b.source] : 'Default budget',
    limit_inr: limit,
    remaining_inr: Math.max(0, limit - total),
    over_inr: over,
    percent: Math.min(100, Math.round((total / limit) * 100)),
    blocked: b !== null && over > 0,
  };
}
