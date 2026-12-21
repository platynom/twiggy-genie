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

export const DELIVERY_FEE_INR = 40;
export const FREE_DELIVERY_THRESHOLD_INR = 500;
export const HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;
export const PREVIEW_TTL_MS = 10 * 60 * 1000; // 10 minutes
