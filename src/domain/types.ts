/**
 * What: Shared DomainContext, clock helper, and HIGH_VALUE_ORDER_THRESHOLD_INR constant.
 * Why: Enables deterministic clock injection across all domain tests.
 * Called by: All src/domain/* modules.
 */

import type { AppDb } from '@/db/client';
import type { AuthProfile } from '@/lib/auth';

export interface DomainContext {
  db: AppDb;
  userId: string;
  profile: AuthProfile;
  /** Injected clock for deterministic testing and order simulation. Defaults to `new Date()`. */
  now?: Date;
}

export function getNow(ctx: DomainContext): Date {
  return ctx.now ?? new Date();
}

export const HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;
export const PREVIEW_TTL_MS = 10 * 60 * 1000; // 10 minutes
