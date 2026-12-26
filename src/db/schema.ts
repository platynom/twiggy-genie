/**
 * What: Drizzle Postgres schema for all tables (nullable dishes.allergens for fail-closed).
 * Why: Shared single source of truth for migrations, PGlite dev, and Neon production.
 * Called by: src/db/client.ts, src/domain/*, src/lib/auth.ts.
 */

import {
  pgTable,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    isEvalUser: boolean('is_eval_user').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_idx').on(t.email)],
);

export const profiles = pgTable('profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  address: text('address').notNull().default(''),
  city: text('city').notNull(),
  lat: doublePrecision('lat'),
  lng: doublePrecision('lng'),
  diet: text('diet').notNull().default('nonveg'), // veg | jain | eggetarian | nonveg
  allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
  defaultBudget: doublePrecision('default_budget').notNull().default(500),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sessions_token_hash_idx').on(t.tokenHash)],
);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('default'),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('api_tokens_token_hash_idx').on(t.tokenHash)],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cityNormalized: text('city_normalized').notNull(),
    address: text('address').notNull(),
    cuisines: jsonb('cuisines').$type<string[]>().notNull().default([]),
    rating: doublePrecision('rating').notNull(),
    prepTimeMin: integer('prep_time_min').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    openTimeIst: text('open_time_ist').notNull(),
    closeTimeIst: text('close_time_ist').notNull(),
    openHours: text('open_hours').notNull().default('10:00-23:00'),
    isOpen: boolean('is_open').notNull().default(true),
    priceBand: integer('price_band').notNull().default(2),
    isTemporarilyClosed: boolean('is_temporarily_closed').notNull().default(false),
    description: text('description').notNull().default(''),
  },
  (t) => [index('restaurants_city_norm_idx').on(t.cityNormalized)],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    priceInr: integer('price_inr').notNull(),
    vegType: text('veg_type').notNull().default('veg'), // veg | egg | nonveg
    isVeg: boolean('is_veg').notNull(),
    isJain: boolean('is_jain').notNull().default(false),
    containsEgg: boolean('contains_egg').notNull().default(false),
    spiceLevel: integer('spice_level').notNull().default(1),
    prepMinutes: integer('prep_minutes').notNull().default(15),
    rating: doublePrecision('rating').notNull().default(4.0),
    // Nullable on purpose: null = allergen data unavailable (triggers fail-closed blocking).
    allergens: jsonb('allergens').$type<string[] | null>(),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    category: text('category').notNull().default('Mains'),
    isAvailable: boolean('is_available').notNull().default(true),
  },
  (t) => [index('dishes_restaurant_id_idx').on(t.restaurantId)],
);

export const carts = pgTable('carts', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id')
    .notNull()
    .references(() => restaurants.id, { onDelete: 'cascade' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    userId: text('user_id')
      .notNull()
      .references(() => carts.userId, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    unitPriceInr: integer('unit_price_inr').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] })],
);

export const orderPreviews = pgTable(
  'order_previews',
  {
    id: text('id').primaryKey(), // 128-bit random hex confirmation_id
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    cartHash: text('cart_hash').notNull(),
    totalInr: integer('total_inr').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    requiresHighValueAck: boolean('requires_high_value_ack').notNull().default(false),
    /** Digest of the cart constraints (meal plan / group) the preview was made under; null = none. */
    constraintDigest: text('constraint_digest'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('order_previews_user_idx').on(t.userId)],
);

/**
 * Restrictions attached to a user's cart by an applied meal plan (or, later, a group).
 * One row per cart owner. Enforced by add_to_cart, preview_order and place_order in the domain
 * layer; removed only by an explicit "leave plan" action or by a successful order.
 */
export const cartConstraints = pgTable('cart_constraints', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  source: text('source').notNull(), // 'plan' | 'group'
  groupId: text('group_id'),
  portions: integer('portions'),
  capInr: integer('cap_inr'),
  /** Every diner's mandatory rules: [{ diet, allergens }]. A dish must satisfy all of them. */
  diners: jsonb('diners').$type<Array<{ diet: string; allergens: string[] }>>().notNull(),
  /** Plan preferences that stay attached (0005): restaurant cuisine, maximum spice, maximum ETA. */
  cuisine: text('cuisine'),
  maxSpice: integer('max_spice'),
  maxEtaMinutes: integer('max_eta_minutes'),
  revision: integer('revision').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * An explicit spending limit the user stated for the current order ("keep it under ₹400").
 * Independent of cart_constraints so removing one never removes the other. One row per user;
 * enforced by every cart edit, preview_order and place_order; removed by an explicit "remove the
 * limit" or by a successful order. The profile's default budget stays a guide, never a limit.
 */
export const spendLimits = pgTable('spend_limits', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  maxTotalInr: integer('max_total_inr').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Shared-link group order drafts. The group never owns a cart or an order: the host imports a
 * frozen revision into the host's own cart (with group cart_constraints) and checks out as usual.
 * Status: open -> frozen -> applied -> ordered; reopen goes back to open; abandoned/expired end it.
 */
export interface GroupSnapshot {
  lines: Array<{ dish_id: string; quantity: number; unit_price_inr: number }>;
  total_inr: number;
  digest: string;
}

export const groups = pgTable(
  'groups',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('open'),
    city: text('city').notNull(),
    restaurantId: text('restaurant_id').references(() => restaurants.id),
    plannedPortions: integer('planned_portions').notNull(),
    /** Rules the host stated for people who have not joined (e.g. "one Jain, one peanut allergy"). */
    reservedDiners: jsonb('reserved_diners').$type<Array<{ diet: string; allergens: string[] }>>().notNull().default([]),
    capInr: integer('cap_inr'),
    cuisine: text('cuisine'),
    maxSpice: integer('max_spice'),
    maxEtaMinutes: integer('max_eta_minutes'),
    /** Exactly what the host approved at freeze: lines, unit prices, total, rules digest (0005). */
    frozenSnapshot: jsonb('frozen_snapshot').$type<GroupSnapshot>(),
    revision: integer('revision').notNull().default(1),
    frozenRevision: integer('frozen_revision'),
    appliedRevision: integer('applied_revision'),
    orderId: text('order_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('groups_owner_idx').on(t.ownerId)],
);

export const groupMembers = pgTable(
  'group_members',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // 'host' | 'guest'
    alias: text('alias').notNull(),
    /** Meal-specific rules ON TOP of the member's saved profile (never looser). */
    extraDiet: text('extra_diet'),
    extraAllergens: jsonb('extra_allergens').$type<string[]>().notNull().default([]),
    readyRevision: integer('ready_revision'),
    /** Fingerprint of the proposal (lines, prices, rules) this member approved (0005). */
    readyDigest: text('ready_digest'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('group_members_group_user_idx').on(t.groupId, t.userId)],
);

export const groupContributions = pgTable(
  'group_contributions',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    memberId: text('member_id').notNull().references(() => groupMembers.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull().references(() => dishes.id),
    quantity: integer('quantity').notNull(),
    /** 'active' or 'declined' (declined by the host, still visible to everyone). */
    status: text('status').notNull().default('active'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('group_contributions_member_dish_idx').on(t.memberId, t.dishId)],
);

export const groupInvites = pgTable(
  'group_invites',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
    /** SHA-256 of the invite secret; the secret itself is never stored. */
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('group_invites_token_idx').on(t.tokenHash)],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    previewId: text('preview_id').references(() => orderPreviews.id),
    status: text('status').notNull().default('PLACED'), // Stored base state: PLACED | CANCELLED
    totalInr: integer('total_inr').notNull(),
    prepTimeMin: integer('prep_time_min').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    deliveryAddress: text('delivery_address').notNull().default(''),
    highValueAck: boolean('high_value_ack').notNull().default(false),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('orders_user_idx').on(t.userId)],
);

export const orderItems = pgTable(
  'order_items',
  {
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull(),
    dishName: text('dish_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceInr: integer('unit_price_inr').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

export const evalRuns = pgTable('eval_runs', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  datasetSource: text('dataset_source').notNull(),
  totalIntents: integer('total_intents').notNull(),
  passed: integer('passed').notNull(),
  violations: integer('violations').notNull(),
  summaryJson: jsonb('summary_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
