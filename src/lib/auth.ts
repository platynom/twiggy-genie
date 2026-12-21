/**
 * What: Password hashing (bcrypt), SHA-256 hashed session/API tokens, and auth guards.
 * Why: Enforces strict Bearer-only auth on /mcp and cookie-or-Bearer on REST routes.
 * Called by: src/app/mcp/route.ts, src/app/api/*, src/domain/types.ts.
 */

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { getDb, extractRows, type AppDb } from '@/db/client';
import { apiTokens, profiles, restaurants, sessions, users } from '@/db/schema';
import type { DietType } from '@/data/types';

export const SESSION_COOKIE_NAME = 'twiggy_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isEvalUser: boolean;
}

export interface AuthProfile {
  userId: string;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
}

export interface AuthContext {
  user: AuthUser;
  profile: AuthProfile;
  authMethod: 'session' | 'bearer';
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(prefix = ''): string {
  return `${prefix}${crypto.randomBytes(32).toString('hex')}`;
}

export function normalizeCity(city: string): string {
  return city.trim().replace(/\s+/g, ' ').toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function getValidCities(db: AppDb): Promise<Array<{ city: string; cityNormalized: string }>> {
  const rows = await db
    .selectDistinct({
      city: restaurants.city,
      cityNormalized: restaurants.cityNormalized,
    })
    .from(restaurants);
  return rows.sort((a, b) => a.city.localeCompare(b.city));
}

export async function getCityCentroidFromDb(
  db: AppDb,
  cityNormalized: string,
): Promise<{ lat: number; lng: number } | null> {
  const res = await db.execute(
    sql`SELECT AVG(lat)::double precision AS lat, AVG(lng)::double precision AS lng FROM restaurants WHERE city_normalized = ${cityNormalized}`,
  );
  const row = extractRows<{ lat: number | null; lng: number | null }>(res)[0];
  if (!row || row.lat === null || row.lng === null) return null;
  return { lat: Number(row.lat), lng: Number(row.lng) };
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

export async function createSession(db: AppDb, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = generateOpaqueToken('tws_');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    id: crypto.randomUUID(),
    userId,
    tokenHash: sha256Hex(token),
    expiresAt,
  });
  return { token, expiresAt };
}

export async function deleteSessionByToken(db: AppDb, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256Hex(token)));
}

export async function createApiToken(
  db: AppDb,
  userId: string,
  label = 'default',
): Promise<{ id: string; token: string; tokenPrefix: string; label: string }> {
  const token = generateOpaqueToken('twg_');
  const id = crypto.randomUUID();
  const tokenPrefix = token.slice(0, 12);
  await db.insert(apiTokens).values({
    id,
    userId,
    label,
    tokenPrefix,
    tokenHash: sha256Hex(token),
  });
  return { id, token, tokenPrefix, label };
}

function rowToAuthContext(
  u: typeof users.$inferSelect,
  p: typeof profiles.$inferSelect,
  authMethod: 'session' | 'bearer',
): AuthContext {
  return {
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      isEvalUser: u.isEvalUser,
    },
    profile: {
      userId: p.userId,
      address: p.address,
      city: p.city,
      lat: p.lat,
      lng: p.lng,
      diet: p.diet as DietType,
      allergens: Array.isArray(p.allergens) ? p.allergens : [],
      defaultBudget: p.defaultBudget,
    },
    authMethod,
  };
}

export async function getAuthFromBearer(db: AppDb, rawToken: string): Promise<AuthContext | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const hash = sha256Hex(rawToken);
  const rows = await db
    .select({ token: apiTokens, user: users, profile: profiles })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, hash), isNull(apiTokens.revokedAt)))
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0];
  // Best-effort last-used timestamp update.
  await db
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiTokens.id, row.token.id));
  return rowToAuthContext(row.user, row.profile, 'bearer');
}

export async function getAuthFromSession(db: AppDb, rawToken: string): Promise<AuthContext | null> {
  if (!rawToken) return null;
  const hash = sha256Hex(rawToken);
  const now = new Date();
  const rows = await db
    .select({ session: sessions, user: users, profile: profiles })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return rowToAuthContext(rows[0].user, rows[0].profile, 'session');
}

export function extractBearerToken(req: Request | NextRequest): string | null {
  const header = req.headers.get('authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export async function requireBearerAuth(req: Request | NextRequest): Promise<AuthContext | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const db = await getDb();
  return getAuthFromBearer(db, token);
}

export async function requireAuth(req: NextRequest): Promise<AuthContext | null> {
  const db = await getDb();
  const bearer = extractBearerToken(req);
  if (bearer) {
    return getAuthFromBearer(db, bearer);
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (cookieToken) {
    return getAuthFromSession(db, cookieToken);
  }
  return null;
}
