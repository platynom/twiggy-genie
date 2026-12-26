/**
 * What: Shared-link group order drafts: create, invite, join, contribute, ready, freeze, apply,
 *       reopen, abandon, and the checks a group cart must pass at preview and checkout.
 * Why: Friends add requests to a shared draft; only the host can import a frozen revision into the
 *      host's OWN cart (one atomic write, then locked against ordinary edits) and check out through
 *      the normal MCP preview + yes. The group never owns a cart or an order.
 *
 * Consistency: every write takes the group row FOR UPDATE and requires the caller's expected
 * revision (stale -> GROUP_CHANGED). Host actions that touch the cart lock in the order
 * host profile (withCartTransaction) -> group row, and nothing locks the other way round.
 * Privacy: views show aliases, readiness and "has restrictions" flags only: never another member's
 * diet or allergy labels, email, address, token or order history.
 * Called by: src/app/api/groups/*, src/domain/cart-constraints.ts, src/domain/order.ts.
 */
import crypto from 'node:crypto';
import type { GroupSnapshot } from '@/db/schema';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { cartItems, carts, dishes, groupContributions, groupInvites, groupMembers, groups, profiles, restaurants } from '@/db/schema';
import { normalizeAllergenList } from './allergens';
import { currentCartVersion, viewCart, withCartTransaction, type CartView } from './cart';
import { loadCartConstraints, setCartConstraints, clearCartConstraints, type CartConstraintsRow, type Diet, type DinerRule } from './cart-constraints';
import { DomainError } from './errors';
import { assertWithinHardLimits, loadHardLimits } from './spend-limit';
import { isRestaurantOpen } from './eta';
import { MAX_LINE_QTY, MAX_PORTIONS, planMeal, preferenceMessage, preferenceProblem, unverifiableAllergens, unverifiableMessage, suitsEveryDiner, validatePlanLines, type PlannerDish, type PlanResult } from './planner';
import { loadPlanningCatalog, travelMinutesFor } from './planner-catalog';
import { sanitizeDisplayName } from './sanitizer';
import { getNow, type DomainContext } from './types';

export const GROUP_TTL_MS = 48 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
type Db = DomainContext['db'];
type GroupRow = typeof groups.$inferSelect;
type MemberRow = typeof groupMembers.$inferSelect;

export class GroupChangedError extends DomainError {
  constructor(readonly view: GroupView | null, message = 'The group changed — review the latest plan.',
    code = 'GROUP_CHANGED', next = 'Reload the group, check the latest plan, then try again.', readonly diff: ReviewDiff | null = null) {
    super(code, message, next, 409);
  }
}

const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
export const hashInvite = (token: string) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');
const notFound = () => new DomainError('GROUP_NOT_FOUND', 'Group not found.', 'Check the link or ask the host for a new invite.', 404);

/** A member's rules for this meal: saved profile (the minimum) plus stricter meal-only extras. */
export function memberRules(profile: { diet: string; allergens: string[] }, m: Pick<MemberRow, 'extraDiet' | 'extraAllergens'>): DinerRule[] {
  const rules: DinerRule[] = [{ diet: profile.diet as Diet, allergens: normalizeAllergenList([...profile.allergens, ...(m.extraAllergens ?? [])]) }];
  if (m.extraDiet && m.extraDiet !== profile.diet) rules.push({ diet: m.extraDiet as Diet, allergens: [] });
  return rules;
}

interface LoadedGroup {
  group: GroupRow;
  members: Array<MemberRow & { profile: { diet: string; allergens: string[] }; rules: DinerRule[] }>;
  /** The host's own profile (for arrival times: the order is delivered to the host). */
  hostProfile: (typeof profiles.$inferSelect) | null;
  contributions: Array<typeof groupContributions.$inferSelect & { dish: typeof dishes.$inferSelect }>;
  restaurant: (typeof restaurants.$inferSelect) | null;
  menu: Array<typeof dishes.$inferSelect>;
}

async function loadGroup(db: Db, groupId: string, lock: boolean): Promise<LoadedGroup | null> {
  const q = db.select().from(groups).where(eq(groups.id, groupId));
  const [group] = lock ? await q.for('update') : await q;
  if (!group) return null;
  const memberRows = await db.select({ m: groupMembers, p: profiles }).from(groupMembers)
    .innerJoin(profiles, eq(profiles.userId, groupMembers.userId))
    .where(eq(groupMembers.groupId, groupId));
  const hostProfile = memberRows.find(({ m }) => m.userId === group.ownerId)?.p ?? null;
  const members = memberRows.map(({ m, p }) => ({ ...m, profile: { diet: p.diet, allergens: p.allergens }, rules: memberRules(p, m) }))
    .sort((a, b) => (a.role === b.role ? a.joinedAt.getTime() - b.joinedAt.getTime() : a.role === 'host' ? -1 : 1));
  const contributionRows = await db.select({ c: groupContributions, d: dishes }).from(groupContributions)
    .innerJoin(dishes, eq(dishes.id, groupContributions.dishId))
    .where(eq(groupContributions.groupId, groupId));
  const [restaurant] = group.restaurantId ? await db.select().from(restaurants).where(eq(restaurants.id, group.restaurantId)) : [];
  const menu = group.restaurantId ? await db.select().from(dishes).where(eq(dishes.restaurantId, group.restaurantId)) : [];
  return {
    group, members, hostProfile, restaurant: restaurant ?? null, menu: menu.sort((a, b) => (a.id < b.id ? -1 : 1)),
    contributions: contributionRows.map(({ c, d }) => ({ ...c, dish: d })).sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

const asPlannerDish = (d: typeof dishes.$inferSelect): PlannerDish => ({
  id: d.id, name: d.name, priceInr: d.priceInr, rating: d.rating, prepMinutes: d.prepMinutes, spiceLevel: d.spiceLevel,
  isAvailable: d.isAvailable, vegType: d.vegType, isVeg: d.isVeg, isJain: d.isJain, containsEgg: d.containsEgg,
  allergens: d.allergens, tags: d.tags ?? [],
});

export interface GroupProposal {
  lines: Array<{ dish_id: string; name: string; quantity: number; unit_price_inr: number; line_total_inr: number; from: Array<{ alias: string; quantity: number }> }>;
  total_inr: number;
  portions_requested: number;
  conflicts: string[];
  contributionConflicts: Map<string, string[]>;
  rules: DinerRule[];
  guestsReady: boolean;
  /** Fingerprint of lines, unit prices, total, rules and preferences: what "ready" and "approve" bind to. */
  digest: string;
}

/** Combined meal from active requests, with every conflict made explicit (nothing dropped). */
/** Every rule that applies: each joined member's, plus the host-stated rules for reserved spots. */
export function groupRules(g: Pick<LoadedGroup, 'members' | 'group'>): DinerRule[] {
  const reserved = (g.group.reservedDiners ?? []).map((r) => ({ diet: r.diet as Diet, allergens: normalizeAllergenList(r.allergens) }));
  return [...g.members.flatMap((m) => m.rules), ...reserved];
}

export function computeProposal(g: LoadedGroup, now: Date): GroupProposal {
  const rules = groupRules(g);
  const aliasOf = new Map(g.members.map((m) => [m.id, m.alias]));
  const contributionConflicts = new Map<string, string[]>();
  const conflicts: string[] = [];
  const open = g.restaurant ? isRestaurantOpen(g.restaurant, now).is_open : false;
  const unknown = unverifiableAllergens(rules);
  // Shown without saying whose restriction it is; blocks approval until changed.
  if (unknown.length) conflicts.push(`A restriction in this group can't be checked: ${unverifiableMessage(unknown)}`);
  if (!g.restaurant) conflicts.push('No restaurant chosen yet.');
  else if (!open) conflicts.push(`${sanitizeDisplayName(g.restaurant.name).clean_name} is closed right now.`);

  const byDish = new Map<string, GroupProposal['lines'][number]>();
  for (const c of g.contributions) {
    if (c.status !== 'active') continue;
    const problems: string[] = [];
    const name = sanitizeDisplayName(c.dish.name).clean_name;
    if (c.dish.restaurantId !== g.group.restaurantId) problems.push('not on this restaurant\'s menu');
    if (!c.dish.isAvailable) problems.push('unavailable');
    if (g.restaurant && c.dish.restaurantId === g.group.restaurantId) {
      const prefs = { cuisine: g.group.cuisine, maxSpice: g.group.maxSpice, maxEtaMinutes: g.group.maxEtaMinutes };
      const r = { name: sanitizeDisplayName(g.restaurant.name).clean_name, cuisine: (g.restaurant.cuisines ?? []).join(', '),
        travelMinutes: g.hostProfile ? travelMinutesFor({ ...g.hostProfile, diet: g.hostProfile.diet as Diet }, g.restaurant) : 0 };
      const pref = preferenceProblem(r, { name, spiceLevel: c.dish.spiceLevel, prepMinutes: c.dish.prepMinutes }, prefs);
      if (pref) problems.push(preferenceMessage(pref, r, { name, spiceLevel: c.dish.spiceLevel, prepMinutes: c.dish.prepMinutes }, prefs).replace(/\.$/, ''));
    }
    if (!suitsEveryDiner(asPlannerDish(c.dish), rules)) {
      const listed = c.dish.allergens === null ? 'no allergen data' : c.dish.allergens.length ? `lists ${c.dish.allergens.join(', ')}` : `${c.dish.vegType ?? 'unknown'} dish`;
      problems.push(`does not suit at least one diner (${listed})`);
    }
    if (problems.length) {
      contributionConflicts.set(c.id, problems);
      conflicts.push(`${aliasOf.get(c.memberId) ?? 'Someone'}'s ${name}: ${problems.join('; ')}.`);
    }
    const line = byDish.get(c.dishId) ?? { dish_id: c.dishId, name, quantity: 0, unit_price_inr: c.dish.priceInr, line_total_inr: 0, from: [] };
    line.quantity += c.quantity;
    line.line_total_inr = line.quantity * line.unit_price_inr;
    line.from.push({ alias: aliasOf.get(c.memberId) ?? 'Someone', quantity: c.quantity });
    byDish.set(c.dishId, line);
  }
  const lines = [...byDish.values()].sort((a, b) => (a.dish_id < b.dish_id ? -1 : 1));
  for (const l of lines) l.from.sort((a, b) => a.alias.localeCompare(b.alias) || a.quantity - b.quantity);
  for (const l of lines) if (l.quantity > MAX_LINE_QTY) conflicts.push(`${l.name}: ${l.quantity} requested; the maximum is ${MAX_LINE_QTY} per dish.`);
  const total = lines.reduce((s, l) => s + l.line_total_inr, 0);
  if (g.group.capInr !== null && total > g.group.capInr) conflicts.push(`Total ₹${total} is over the shared ₹${g.group.capInr} budget by ₹${total - g.group.capInr}.`);
  const digest = proposalDigest(lines, total, rules, g.group);
  const guestsReady = g.members.filter((m) => m.role === 'guest').every((m) => isReady(m, g.group, digest));
  return { lines, total_inr: total, portions_requested: lines.reduce((s, l) => s + l.quantity, 0), conflicts, contributionConflicts, rules, guestsReady, digest };
}

function proposalDigest(lines: GroupProposal['lines'], total: number, rules: DinerRule[], G: GroupRow): string {
  const canonical = JSON.stringify({
    l: lines.map((l) => [l.dish_id, l.quantity, l.unit_price_inr]), t: total, r: digestRules(rules),
    p: [G.restaurantId, G.capInr, G.cuisine, G.maxSpice, G.maxEtaMinutes, G.plannedPortions],
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32);
}

/** Ready = approved THIS version AND these exact lines, prices and rules (a price change expires it). */
function isReady(m: Pick<MemberRow, 'readyRevision' | 'readyDigest'>, G: GroupRow, digest: string): boolean {
  return m.readyRevision === G.revision && m.readyDigest === digest;
}

export interface GroupView {
  id: string;
  status: string;
  expired: boolean;
  is_host: boolean;
  you: { member_id: string; alias: string; ready: boolean; extra_diet: string | null; extra_allergens: string[] };
  city: string;
  restaurant: { id: string; name: string; is_open: boolean } | null;
  cap_inr: number | null;
  planned_portions: number;
  joined_count: number;
  reserved_portions: number;
  revision: number;
  frozen_revision: number | null;
  applied_revision: number | null;
  updated_at: string;
  expires_at: string;
  members: Array<{ alias: string; role: string; ready: boolean; has_restrictions: boolean; is_you: boolean }>;
  /** Host-stated rules for spots nobody has joined yet. Labels are shown to the host only. */
  reserved_rules: { count: number; labels: string[] | null };
  contributions: Array<{ id: string; alias: string; is_yours: boolean; dish_id: string; dish_name: string; quantity: number; unit_price_inr: number; status: string; conflicts: string[] }>;
  lines: GroupProposal['lines'];
  total_inr: number;
  remaining_inr: number | null;
  portions_requested: number;
  conflicts: string[];
  /** Requested portions differ from the planned headcount: the host must decide explicitly. */
  portion_mismatch: { planned: number; requested: number } | null;
  preferences: { cuisine: string | null; max_spice: number | null; max_eta_minutes: number | null };
  proposal_digest: string;
  blockers: string[];
  menu: Array<{ dish_id: string; name: string; price_inr: number; veg_type: string | null; allergens: string[] | null; is_available: boolean; suits_everyone: boolean }>;
  order: { placed: true; order_id?: string } | null;
}

function freezeBlockers(g: LoadedGroup, p: GroupProposal, now: Date): string[] {
  const b: string[] = [];
  if (g.group.expiresAt <= now) b.push('This draft has expired.');
  if (p.lines.length === 0) b.push('No dishes requested yet.');
  b.push(...p.conflicts);
  const notReady = g.members.filter((m) => m.role === 'guest' && !isReady(m, g.group, p.digest)).map((m) => m.alias);
  if (notReady.length) b.push(`Waiting for ${notReady.join(', ')} to mark ready for this version.`);
  return b;
}

export function buildView(g: LoadedGroup, viewerId: string, now: Date): GroupView {
  const me = g.members.find((m) => m.userId === viewerId);
  if (!me) throw notFound();
  const p = computeProposal(g, now);
  const isHost = g.group.ownerId === viewerId;
  return {
    id: g.group.id, status: g.group.status, expired: g.group.expiresAt <= now, is_host: isHost,
    you: { member_id: me.id, alias: me.alias, ready: me.role === 'host' || isReady(me, g.group, p.digest), extra_diet: me.extraDiet, extra_allergens: me.extraAllergens ?? [] },
    city: g.group.city,
    restaurant: g.restaurant ? { id: g.restaurant.id, name: sanitizeDisplayName(g.restaurant.name).clean_name, is_open: isRestaurantOpen(g.restaurant, now).is_open } : null,
    cap_inr: g.group.capInr, planned_portions: g.group.plannedPortions, joined_count: g.members.length,
    reserved_portions: Math.max(0, g.group.plannedPortions - g.members.length),
    revision: g.group.revision, frozen_revision: g.group.frozenRevision, applied_revision: g.group.appliedRevision,
    updated_at: g.group.updatedAt.toISOString(), expires_at: g.group.expiresAt.toISOString(),
    members: g.members.map((m) => ({
      alias: m.alias, role: m.role, ready: m.role === 'host' || isReady(m, g.group, p.digest),
      has_restrictions: m.rules.some((r) => r.diet !== 'nonveg' || r.allergens.length > 0), is_you: m.userId === viewerId,
    })),
    reserved_rules: {
      count: (g.group.reservedDiners ?? []).length,
      labels: isHost ? (g.group.reservedDiners ?? []).map((r) => [r.diet !== 'nonveg' ? r.diet : null, r.allergens.length ? `avoid ${r.allergens.join(', ')}` : null].filter(Boolean).join(', ') || 'no restriction') : null,
    },
    contributions: g.contributions.map((c) => {
      const m = g.members.find((x) => x.id === c.memberId);
      return { id: c.id, alias: m?.alias ?? 'Someone', is_yours: c.memberId === me.id, dish_id: c.dishId, dish_name: sanitizeDisplayName(c.dish.name).clean_name,
        quantity: c.quantity, unit_price_inr: c.dish.priceInr, status: c.status, conflicts: p.contributionConflicts.get(c.id) ?? [] };
    }),
    lines: p.lines, total_inr: p.total_inr, remaining_inr: g.group.capInr !== null ? g.group.capInr - p.total_inr : null,
    portions_requested: p.portions_requested, conflicts: p.conflicts,
    portion_mismatch: p.lines.length && p.portions_requested !== g.group.plannedPortions ? { planned: g.group.plannedPortions, requested: p.portions_requested } : null,
    preferences: { cuisine: g.group.cuisine, max_spice: g.group.maxSpice, max_eta_minutes: g.group.maxEtaMinutes },
    proposal_digest: p.digest,
    blockers: g.group.status === 'open' ? freezeBlockers(g, p, now) : [],
    menu: g.menu.map((d) => ({ dish_id: d.id, name: sanitizeDisplayName(d.name).clean_name, price_inr: d.priceInr, veg_type: d.vegType,
      allergens: d.allergens, is_available: d.isAvailable, suits_everyone: d.isAvailable && suitsEveryDiner(asPlannerDish(d), p.rules) })),
    order: g.group.status === 'ordered' ? { placed: true, ...(isHost && g.group.orderId ? { order_id: g.group.orderId } : {}) } : null,
  };
}

export async function getGroupView(ctx: DomainContext, groupId: string): Promise<GroupView> {
  const g = await loadGroup(ctx.db, groupId, false);
  if (!g) throw notFound();
  return buildView(g, ctx.userId, getNow(ctx));
}

export async function listMyGroups(ctx: DomainContext): Promise<Array<{ id: string; status: string; is_host: boolean; updated_at: string }>> {
  const rows = await ctx.db.select({ g: groups }).from(groupMembers).innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.userId, ctx.userId));
  return rows.map(({ g }) => ({ id: g.id, status: g.status, is_host: g.ownerId === ctx.userId, updated_at: g.updatedAt.toISOString() }))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 10);
}

function cleanAlias(raw: string): string {
  const a = sanitizeDisplayName(raw.replace(/[\u0000-\u001f]/g, '').trim()).clean_name.slice(0, 24).trim();
  if (!a) throw new DomainError('INVALID_ALIAS', 'Pick a display name.', 'Use 1–24 characters.', 400);
  return a;
}

export async function createGroup(ctx: DomainContext, input: {
  city?: string | null; planned_portions: number; cap_inr: number | null; cuisine?: string | null; restaurant_id: string;
  max_spice?: number | null; max_eta_minutes?: number | null;
  alias?: string | null; seed_lines?: Array<{ dish_id: string; quantity: number }>;
  reserved_diners?: Array<{ diet: Diet; allergens: string[] }>;
}): Promise<{ id: string }> {
  const now = getNow(ctx);
  if (!Number.isInteger(input.planned_portions) || input.planned_portions < 1 || input.planned_portions > MAX_PORTIONS) {
    throw new DomainError('INVALID_PORTIONS', `Planned portions must be 1–${MAX_PORTIONS}.`, 'Fix the guest count.', 400);
  }
  return ctx.db.transaction(async (db) => {
    const [r] = await db.select().from(restaurants).where(eq(restaurants.id, input.restaurant_id));
    if (!r) throw new DomainError('RESTAURANT_NOT_FOUND', 'That restaurant does not exist.', 'Pick a restaurant from the plan.', 404);
    const id = newId('grp');
    await db.insert(groups).values({
      id, ownerId: ctx.userId, status: 'open', city: input.city?.trim() || r.city, restaurantId: r.id,
      plannedPortions: input.planned_portions, capInr: input.cap_inr, cuisine: input.cuisine ?? null,
      maxSpice: input.max_spice ?? null, maxEtaMinutes: input.max_eta_minutes ?? null,
      reservedDiners: (input.reserved_diners ?? []).slice(0, MAX_PORTIONS).map((d) => ({ diet: d.diet, allergens: normalizeAllergenList(d.allergens) })),
      revision: 1, expiresAt: new Date(now.getTime() + GROUP_TTL_MS), createdAt: now, updatedAt: now,
    });
    const hostId = newId('mem');
    await db.insert(groupMembers).values({ id: hostId, groupId: id, userId: ctx.userId, role: 'host', alias: cleanAlias(input.alias || 'Host') /* never default to the account name */, extraAllergens: [], joinedAt: now });
    for (const l of input.seed_lines ?? []) {
      const [d] = await db.select().from(dishes).where(and(eq(dishes.id, l.dish_id), eq(dishes.restaurantId, r.id)));
      if (!d || !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > MAX_LINE_QTY) {
        throw new DomainError('INVALID_SEED', `${l.dish_id} is not a valid starting dish here.`, 'Start from a plan at this restaurant.', 400);
      }
      await db.insert(groupContributions).values({ id: newId('con'), groupId: id, memberId: hostId, dishId: d.id, quantity: l.quantity, status: 'active', updatedAt: now });
    }
    return { id };
  });
}

/** Runs `work` with the group row locked; checks membership and the expected revision. */
async function withGroupLock<T>(
  ctx: DomainContext, groupId: string, expectedRevision: number | null,
  work: (db: Db, g: LoadedGroup, me: LoadedGroup['members'][number], now: Date) => Promise<T>,
): Promise<T> {
  const now = getNow(ctx);
  return ctx.db.transaction(async (db) => {
    const g = await loadGroup(db, groupId, true);
    if (!g) throw notFound();
    const me = g.members.find((m) => m.userId === ctx.userId);
    if (!me) throw notFound();
    if (expectedRevision !== null && expectedRevision !== g.group.revision) throw new GroupChangedError(buildView(g, ctx.userId, now));
    return work(db, g, me, now);
  });
}

async function bump(db: Db, g: GroupRow, now: Date, patch: Partial<typeof groups.$inferInsert> = {}) {
  await db.update(groups).set({ revision: g.revision + 1, updatedAt: now, ...patch }).where(eq(groups.id, g.id));
}
function requireOpen(g: GroupRow, now: Date) {
  if (g.expiresAt <= now) throw new DomainError('GROUP_EXPIRED', 'This group draft has expired.', 'The host can abandon it and start a new group.', 409);
  if (g.status !== 'open') throw new DomainError('GROUP_NOT_OPEN', `The group is ${g.status}; changes are paused.`, g.status === 'frozen' || g.status === 'applied' ? 'Ask the host to reopen the group to make changes.' : 'Start a new group.', 409);
}
function requireHost(g: GroupRow, userId: string) {
  if (g.ownerId !== userId) throw new DomainError('HOST_ONLY', 'Only the host can do that.', 'Ask the host.', 403);
}

export type MemberAction =
  | { action: 'contribute'; dish_id: string; quantity: number }
  | { action: 'set_extras'; extra_diet: Diet | null; extra_allergens: string[] }
  | { action: 'ready'; ready: boolean }
  | { action: 'leave' }
  | { action: 'decline' | 'restore'; contribution_id: string }
  | { action: 'settings'; cap_inr?: number | null; planned_portions?: number; clear_reserved_rules?: boolean }
  | { action: 'adopt_plan'; restaurant_id: string; lines: Array<{ dish_id: string; quantity: number }> }
  | { action: 'freeze'; accept_portion_difference?: boolean }
  | { action: 'reopen' };

export async function groupAction(ctx: DomainContext, groupId: string, expectedRevision: number, a: MemberAction): Promise<GroupView | null> {
  await withGroupLock(ctx, groupId, expectedRevision, async (db, g, me, now) => {
    const G = g.group;
    switch (a.action) {
      case 'contribute': {
        requireOpen(G, now);
        if (!Number.isInteger(a.quantity) || a.quantity < 0 || a.quantity > MAX_LINE_QTY) throw new DomainError('INVALID_QUANTITY', `Quantity must be 0–${MAX_LINE_QTY}.`, 'Use 0 to remove your request.', 400);
        const [d] = await db.select().from(dishes).where(and(eq(dishes.id, a.dish_id), eq(dishes.restaurantId, G.restaurantId ?? '')));
        if (!d) throw new DomainError('DISH_NOT_IN_GROUP_RESTAURANT', 'That dish is not on this group\'s restaurant menu.', 'Pick a dish from the group menu.', 400);
        const others = g.contributions.filter((c) => c.dishId === d.id && c.memberId !== me.id && c.status === 'active').reduce((s, c) => s + c.quantity, 0);
        if (others + a.quantity > MAX_LINE_QTY) throw new DomainError('QUANTITY_LIMIT', `That would make ${others + a.quantity} × ${d.name}; the maximum is ${MAX_LINE_QTY} per dish.`, 'Request fewer.', 400);
        const mine = g.contributions.find((c) => c.memberId === me.id && c.dishId === d.id);
        if (a.quantity === 0) {
          if (mine) await db.delete(groupContributions).where(eq(groupContributions.id, mine.id));
        } else if (mine) {
          await db.update(groupContributions).set({ quantity: a.quantity, status: 'active', updatedAt: now }).where(eq(groupContributions.id, mine.id));
        } else {
          await db.insert(groupContributions).values({ id: newId('con'), groupId: G.id, memberId: me.id, dishId: d.id, quantity: a.quantity, status: 'active', updatedAt: now });
        }
        return bump(db, G, now);
      }
      case 'set_extras': {
        requireOpen(G, now);
        await db.update(groupMembers).set({ extraDiet: a.extra_diet, extraAllergens: normalizeAllergenList(a.extra_allergens) }).where(eq(groupMembers.id, me.id));
        return bump(db, G, now);
      }
      case 'ready': {
        requireOpen(G, now);
        const digest = computeProposal(g, now).digest;
        await db.update(groupMembers).set({ readyRevision: a.ready ? G.revision : null, readyDigest: a.ready ? digest : null }).where(eq(groupMembers.id, me.id));
        return db.update(groups).set({ updatedAt: now }).where(eq(groups.id, G.id)); // readiness is not a plan change
      }
      case 'leave': {
        if (me.role === 'host') throw new DomainError('HOST_CANNOT_LEAVE', 'The host cannot leave.', 'Abandon the group instead.', 400);
        await db.delete(groupMembers).where(eq(groupMembers.id, me.id));
        // Membership changed: an approved or imported version is no longer valid.
        return bump(db, G, now, G.status === 'frozen' || G.status === 'applied' ? { status: 'open', frozenRevision: null } : {});
      }
      case 'decline':
      case 'restore': {
        requireHost(G, ctx.userId); requireOpen(G, now);
        const c = g.contributions.find((x) => x.id === a.contribution_id);
        if (!c) throw new DomainError('CONTRIBUTION_NOT_FOUND', 'That request is gone.', 'Reload the group.', 404);
        await db.update(groupContributions).set({ status: a.action === 'decline' ? 'declined' : 'active', updatedAt: now }).where(eq(groupContributions.id, c.id));
        return bump(db, G, now);
      }
      case 'settings': {
        requireHost(G, ctx.userId); requireOpen(G, now);
        const portions = a.planned_portions ?? G.plannedPortions;
        if (!Number.isInteger(portions) || portions < 1 || portions > MAX_PORTIONS) throw new DomainError('INVALID_PORTIONS', `Planned portions must be 1–${MAX_PORTIONS}.`, 'Fix the guest count.', 400);
        return bump(db, G, now, {
          plannedPortions: portions, capInr: a.cap_inr === undefined ? G.capInr : a.cap_inr,
          ...(a.clear_reserved_rules ? { reservedDiners: [] } : {}), // explicit host decision, visible to all
        });
      }
      case 'adopt_plan': {
        // Host replaces only the host's own requests with a plan re-validated against everyone's
        // CURRENT rules. Guests' requests stay; any at the old restaurant become visible conflicts.
        requireHost(G, ctx.userId); requireOpen(G, now);
        const catalog = await loadPlanningCatalog({ ...ctx, db, now }, G.city);
        const portions = a.lines.reduce((n, l) => n + l.quantity, 0);
        const check = validatePlanLines({ portions, capInr: G.capInr, diners: groupRules(g), cuisine: G.cuisine, maxSpice: G.maxSpice, maxEtaMinutes: G.maxEtaMinutes }, catalog, a.restaurant_id, a.lines);
        if (!check.ok) throw new DomainError('PLAN_INVALID', `That plan no longer fits the group: ${check.problems.join(' ')}`, 'Ask for a new suggestion.', 409);
        await db.delete(groupContributions).where(eq(groupContributions.memberId, me.id));
        for (const l of a.lines) {
          await db.insert(groupContributions).values({ id: newId('con'), groupId: G.id, memberId: me.id, dishId: l.dish_id, quantity: l.quantity, status: 'active', updatedAt: now });
        }
        return bump(db, G, now, { restaurantId: a.restaurant_id });
      }
      case 'freeze': {
        requireHost(G, ctx.userId); requireOpen(G, now);
        const p = computeProposal(g, now);
        const blockers = freezeBlockers(g, p, now);
        if (blockers.length) throw new DomainError('GROUP_NOT_READY', blockers.join(' '), 'Resolve these first; nothing was frozen.', 409);
        if (p.portions_requested !== G.plannedPortions && a.accept_portion_difference !== true) {
          throw new DomainError('PORTION_DECISION_REQUIRED',
            `The requests add up to ${p.portions_requested} portions, but ${G.plannedPortions} were planned.`,
            `Confirm ordering ${p.portions_requested} portions, or adjust the requests or the planned count. Nothing was frozen.`, 409);
        }
        // Approval is bound to exactly these lines, prices, total and rules.
        const snapshot: GroupSnapshot = { lines: p.lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity, unit_price_inr: l.unit_price_inr })), total_inr: p.total_inr, digest: p.digest };
        return db.update(groups).set({ status: 'frozen', frozenRevision: G.revision, frozenSnapshot: snapshot, updatedAt: now }).where(eq(groups.id, G.id));
      }
      case 'reopen': {
        requireHost(G, ctx.userId);
        if (G.status !== 'frozen' && G.status !== 'applied') throw new DomainError('GROUP_NOT_FROZEN', 'Only a frozen or imported group can be reopened.', 'Reload the group.', 409);
        // The imported cart stays locked with the group's rules; checkout is blocked until re-applied or abandoned.
        return bump(db, G, now, { status: 'open', frozenRevision: null, frozenSnapshot: null });
      }
    }
  });
  return a.action === 'leave' ? null : getGroupView(ctx, groupId); // a guest who left can no longer see the group
}

/**
 * Host-only: run the deterministic planner over the group's CURRENT combined rules (joined members'
 * profiles + meal extras + host-stated reserved rules). Only dishes come back, never anyone's rules.
 */
export async function suggestForGroup(ctx: DomainContext, groupId: string): Promise<PlanResult> {
  const g = await loadGroup(ctx.db, groupId, false);
  if (!g || !g.members.some((m) => m.userId === ctx.userId)) throw notFound();
  requireHost(g.group, ctx.userId);
  const catalog = await loadPlanningCatalog(ctx, g.group.city);
  return planMeal({ portions: g.group.plannedPortions, capInr: g.group.capInr, diners: groupRules(g), cuisine: g.group.cuisine, maxSpice: g.group.maxSpice, maxEtaMinutes: g.group.maxEtaMinutes, preferRestaurantId: g.group.restaurantId }, catalog, g.group.city);
}

// ---------- Invites ----------

export async function createInvite(ctx: DomainContext, groupId: string, expectedRevision: number): Promise<{ token: string; expires_at: string }> {
  return withGroupLock(ctx, groupId, expectedRevision, async (db, g, _me, now) => {
    requireHost(g.group, ctx.userId);
    requireOpen(g.group, now);
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Math.min(now.getTime() + INVITE_TTL_MS, g.group.expiresAt.getTime()));
    await db.insert(groupInvites).values({ id: newId('inv'), groupId, tokenHash: hashInvite(token), expiresAt, createdAt: now });
    return { token, expires_at: expiresAt.toISOString() };
  });
}

export async function revokeInvites(ctx: DomainContext, groupId: string): Promise<{ revoked: number }> {
  return withGroupLock(ctx, groupId, null, async (db, g, _me, now) => {
    requireHost(g.group, ctx.userId);
    const rows = await db.update(groupInvites).set({ revokedAt: now })
      .where(and(eq(groupInvites.groupId, groupId), isNull(groupInvites.revokedAt))).returning({ id: groupInvites.id });
    return { revoked: rows.length };
  });
}

export interface InviteSummary { group_id: string; host_alias: string; city: string; restaurant_name: string | null; planned_portions: number; joined_count: number; cap_inr: number | null; status: string }

/** Validates an invite secret. Returns only a minimal public summary (no member details). */
export async function inspectInvite(db: Db, token: string, now: Date): Promise<InviteSummary> {
  const invalid = new DomainError('INVITE_INVALID', 'This invite link is invalid, expired or revoked.', 'Ask the host for a new link.', 404);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw invalid;
  const [inv] = await db.select().from(groupInvites)
    .where(and(eq(groupInvites.tokenHash, hashInvite(token)), isNull(groupInvites.revokedAt), gt(groupInvites.expiresAt, now)));
  if (!inv) throw invalid;
  const g = await loadGroup(db, inv.groupId, false);
  if (!g || g.group.expiresAt <= now || ['abandoned', 'ordered'].includes(g.group.status)) throw invalid;
  return {
    group_id: g.group.id, host_alias: g.members.find((m) => m.role === 'host')?.alias ?? 'Host', city: g.group.city,
    restaurant_name: g.restaurant ? sanitizeDisplayName(g.restaurant.name).clean_name : null,
    planned_portions: g.group.plannedPortions, joined_count: g.members.length, cap_inr: g.group.capInr, status: g.group.status,
  };
}

export async function joinGroup(ctx: DomainContext, token: string, input: {
  alias: string; use_profile_restrictions: boolean; extra_diet?: Diet | null; extra_allergens?: string[];
}): Promise<{ group_id: string; already_member: boolean }> {
  if (input.use_profile_restrictions !== true) {
    throw new DomainError('CONSENT_REQUIRED', 'Joining uses your saved diet and allergies for this meal.', 'Tick the box to share that your restrictions apply (others only see that you have some, not what they are).', 400);
  }
  const now = getNow(ctx);
  const summary = await inspectInvite(ctx.db, token, now);
  return ctx.db.transaction(async (db) => {
    const g = await loadGroup(db, summary.group_id, true);
    if (!g) throw notFound();
    if (g.members.some((m) => m.userId === ctx.userId)) return { group_id: g.group.id, already_member: true }; // idempotent
    requireOpen(g.group, now);
    if (g.members.length >= MAX_PORTIONS) throw new DomainError('GROUP_FULL', 'This group is full.', 'Ask the host.', 409);
    await db.insert(groupMembers).values({
      id: newId('mem'), groupId: g.group.id, userId: ctx.userId, role: 'guest', alias: cleanAlias(input.alias),
      extraDiet: input.extra_diet ?? null, extraAllergens: normalizeAllergenList(input.extra_allergens ?? []), joinedAt: now,
    });
    await bump(db, g.group, now); // membership is a plan change: everyone's readiness resets
    return { group_id: g.group.id, already_member: false };
  });
}

// ---------- Host cart import and abandonment ----------

export interface GroupApplyResult { cart: CartView; cart_version: string; already_applied: boolean; view: GroupView }

/** Import the frozen revision into the host's own cart in one transaction (idempotent). */
export async function applyGroupToCart(ctx: DomainContext, groupId: string, input: {
  expected_revision: number; expected_cart_version: string; on_conflict?: 'replace';
}): Promise<GroupApplyResult> {
  const result = await withCartTransaction(ctx, async (locked): Promise<{ already: boolean; review?: ReviewDiff }> => {
    const now = getNow(locked);
    const g = await loadGroup(locked.db, groupId, true); // lock order: host profile -> group
    if (!g || !g.members.some((m) => m.userId === locked.userId)) throw notFound();
    requireHost(g.group, locked.userId);
    const existing = await loadCartConstraints(locked.db, locked.userId);
    if (g.group.status === 'applied' && g.group.appliedRevision === g.group.revision && existing?.groupId === groupId) {
      return { already: true }; // double click / retry: nothing is merged twice
    }
    if (input.expected_revision !== g.group.revision) throw new GroupChangedError(buildView(g, locked.userId, now));
    if (g.group.status !== 'frozen' || g.group.frozenRevision !== g.group.revision) {
      throw new DomainError('GROUP_NOT_FROZEN', 'Freeze the latest version before importing it.', 'Freeze the group, then apply.', 409);
    }
    if (g.group.expiresAt <= now) throw new DomainError('GROUP_EXPIRED', 'This group draft has expired.', 'Abandon it and start a new group.', 409);
    const p = computeProposal(g, now); // current member profiles, current catalog and prices
    const blockers = [...p.conflicts, ...(p.guestsReady ? [] : ['Not every guest is ready for this version.'])];
    if (p.lines.length === 0) blockers.push('No dishes to import.');
    if (blockers.length) throw new DomainError('GROUP_NOT_READY', blockers.join(' '), 'Reopen the group and resolve these; nothing was imported.', 409);
    // Approval covers exactly the reviewed lines, prices, total and rules. Any difference reopens the
    // group (readiness expires with the new revision), keeps the cart as it is and asks for a new review.
    const snap = g.group.frozenSnapshot;
    if (!snap || snap.digest !== p.digest) {
      await locked.db.update(groups).set({ status: 'open', frozenRevision: null, frozenSnapshot: null, revision: g.group.revision + 1, updatedAt: now })
        .where(eq(groups.id, groupId));
      return { already: false, review: snapshotDiff(snap, p) };
    }

    const before = await viewCart(locked);
    if (await currentCartVersion(locked, before) !== input.expected_cart_version) {
      throw new DomainError('CART_CHANGED', 'Your cart changed since you reviewed the import.', 'Review the change again.', 409);
    }
    if (existing && existing.source === 'plan' && input.on_conflict !== 'replace') {
      throw new DomainError('CART_CONFLICT', 'Your cart follows a meal plan.', 'Choose to replace it with the group order.', 409);
    }
    if (existing?.source === 'group' && existing.groupId !== groupId) {
      throw new DomainError('GROUP_CART_LOCKED', 'Your cart holds a different group order.', 'Finish or abandon that group first.', 409);
    }
    if (before.items.length > 0 && input.on_conflict !== 'replace' && existing?.groupId !== groupId) {
      throw new DomainError('CART_CONFLICT', 'Your cart already has items.', 'Choose to replace them with the group order, or keep your cart and skip the import.', 409);
    }
    await locked.db.delete(carts).where(eq(carts.userId, locked.userId));
    await locked.db.insert(carts).values({ userId: locked.userId, restaurantId: g.group.restaurantId!, updatedAt: now });
    for (const l of p.lines) {
      await locked.db.insert(cartItems).values({ userId: locked.userId, dishId: l.dish_id, quantity: l.quantity, unitPriceInr: l.unit_price_inr });
    }
    await setCartConstraints(locked, {
      source: 'group', groupId, portions: p.portions_requested, capInr: g.group.capInr, diners: p.rules,
      cuisine: g.group.cuisine, maxSpice: g.group.maxSpice, maxEtaMinutes: g.group.maxEtaMinutes,
    });
    // The host's own stated order limit still applies to the imported order (strictest binds).
    assertWithinHardLimits(p.total_inr, await loadHardLimits(locked), 'Importing this group order', { changed: "Your cart hasn't been changed." });
    await locked.db.update(groups).set({ status: 'applied', appliedRevision: g.group.revision, updatedAt: now }).where(eq(groups.id, groupId));
    return { already: false };
  });
  if (result.review) {
    const d = result.review;
    const parts = [
      ...d.price_changes.map((c) => `${c.name}: ₹${c.old_unit_price_inr} → ₹${c.new_unit_price_inr} each`),
      ...d.quantity_changes.map((c) => `${c.name}: ${c.old_quantity ?? 0} → ${c.new_quantity ?? 0}`),
      ...(d.rules_changed ? ['the group\'s rules or preferences changed'] : []),
    ];
    const totals = d.old_total_inr === null ? '' : ` The total is now ₹${d.new_total_inr} (approved ₹${d.old_total_inr}).`;
    throw new GroupChangedError(await getGroupView(ctx, groupId),
      `The group order changed after it was approved${parts.length ? `: ${parts.join('; ')}` : ''}.${totals} Your cart was not changed.`,
      'GROUP_REVIEW_REQUIRED', 'The group was reopened: everyone must mark ready again, and the host must freeze and apply the new version.', d);
  }
  const cart = await viewCart(ctx);
  return { cart, cart_version: await currentCartVersion(ctx, cart), already_applied: result.already, view: await getGroupView(ctx, groupId) };
}

export interface ReviewDiff {
  old_total_inr: number | null; new_total_inr: number;
  price_changes: Array<{ dish_id: string; name: string; old_unit_price_inr: number; new_unit_price_inr: number }>;
  quantity_changes: Array<{ dish_id: string; name: string; old_quantity: number | null; new_quantity: number | null }>;
  rules_changed: boolean;
}

function snapshotDiff(snap: GroupSnapshot | null, p: GroupProposal): ReviewDiff {
  const old = new Map((snap?.lines ?? []).map((l) => [l.dish_id, l]));
  const now = new Map(p.lines.map((l) => [l.dish_id, l]));
  const price_changes: ReviewDiff['price_changes'] = [];
  const quantity_changes: ReviewDiff['quantity_changes'] = [];
  for (const l of p.lines) {
    const o = old.get(l.dish_id);
    if (o && o.unit_price_inr !== l.unit_price_inr) price_changes.push({ dish_id: l.dish_id, name: l.name, old_unit_price_inr: o.unit_price_inr, new_unit_price_inr: l.unit_price_inr });
    if (!o || o.quantity !== l.quantity) quantity_changes.push({ dish_id: l.dish_id, name: l.name, old_quantity: o?.quantity ?? null, new_quantity: l.quantity });
  }
  for (const o of old.values()) if (!now.has(o.dish_id)) quantity_changes.push({ dish_id: o.dish_id, name: o.dish_id, old_quantity: o.quantity, new_quantity: null });
  const linesSame = price_changes.length === 0 && quantity_changes.length === 0;
  return { old_total_inr: snap?.total_inr ?? null, new_total_inr: p.total_inr, price_changes, quantity_changes, rules_changed: !!snap && linesSame };
}

/** Host ends the draft. An imported group cart is cleared with it; an unrelated cart is untouched. */
export async function abandonGroup(ctx: DomainContext, groupId: string): Promise<{ cart_cleared: boolean }> {
  return withCartTransaction(ctx, async (locked) => {
    const now = getNow(locked);
    const g = await loadGroup(locked.db, groupId, true);
    if (!g || !g.members.some((m) => m.userId === locked.userId)) throw notFound();
    requireHost(g.group, locked.userId);
    if (g.group.status === 'ordered') throw new DomainError('GROUP_ORDERED', 'This group was already ordered.', 'Track or cancel the order from your orders list.', 409);
    const c = await loadCartConstraints(locked.db, locked.userId);
    let cleared = false;
    if (c?.source === 'group' && c.groupId === groupId) {
      await locked.db.delete(carts).where(eq(carts.userId, locked.userId));
      await clearCartConstraints(locked);
      cleared = true;
    }
    await locked.db.update(groups).set({ status: 'abandoned', revision: g.group.revision + 1, updatedAt: now }).where(eq(groups.id, groupId));
    await locked.db.update(groupInvites).set({ revokedAt: now }).where(and(eq(groupInvites.groupId, groupId), isNull(groupInvites.revokedAt)));
    return { cart_cleared: cleared };
  });
}

// ---------- Checks used by add_to_cart, preview_order and place_order ----------

const digestRules = (rules: DinerRule[]) => JSON.stringify(rules.map((r) => ({ d: r.diet, a: [...r.allergens].sort() })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));

/**
 * Re-reads the group, every member's CURRENT restrictions and current prices. Any change since
 * the import (membership, a stricter profile, reopening, expiry, a price) requires a new review.
 */
export async function assertGroupCartStillValid(ctx: DomainContext, row: CartConstraintsRow): Promise<void> {
  const changed = (why: string) => new DomainError('CART_MODIFIED', `The group order needs a new review: ${why}`,
    'Tell the user the host must reopen the group, review the latest version and apply it again before checkout.', 409);
  const g = row.groupId ? await loadGroup(ctx.db, row.groupId, true) : null;
  const now = getNow(ctx);
  if (!g) throw changed('the group no longer exists.');
  if (g.group.status !== 'applied' || g.group.appliedRevision !== g.group.revision) throw changed('the group was reopened or changed.');
  if (g.group.expiresAt <= now) throw changed('the group draft expired.');
  if (digestRules(groupRules(g)) !== digestRules(row.diners as DinerRule[])) throw changed('a diner\'s restrictions or the member list changed.');
  const lines = await ctx.db.select({ item: cartItems, dish: dishes }).from(cartItems).innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, ctx.userId));
  if (lines.some((l) => l.item.unitPriceInr !== l.dish.priceInr)) throw changed('a price changed.');
}

/** After a successful group checkout: participants see only "order placed". */
export async function markGroupOrdered(db: Db, groupId: string, orderId: string, now: Date): Promise<void> {
  await db.update(groups).set({ status: 'ordered', orderId, updatedAt: now }).where(eq(groups.id, groupId));
  await db.update(groupInvites).set({ revokedAt: now }).where(and(eq(groupInvites.groupId, groupId), isNull(groupInvites.revokedAt)));
}
