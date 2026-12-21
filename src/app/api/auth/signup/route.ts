/**
 * What: POST /api/auth/signup account + dietary profile creation route.
 * Why: Creates an isolated user, profile, and httpOnly session cookie atomically.
 * Called by: src/app/signup/page.tsx, REST clients.
 */

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { normalizeAllergenList } from '@/domain/allergens';
import { DomainError, jsonError } from '@/domain/errors';
import {
  createSession,
  getCityCentroidFromDb,
  getValidCities,
  hashPassword,
  normalizeCity,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(1).max(100),
  address: z.string().max(300).optional().default(''),
  city: z.string().min(1),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('nonveg'),
  allergens: z.array(z.string()).optional().default([]),
  default_budget: z.number().int().positive().max(100000).optional().default(500),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const input = signupSchema.parse(body);
    const email = input.email.trim().toLowerCase();
    const db = await getDb();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing.length > 0) {
      throw new DomainError(
        'EMAIL_EXISTS',
        'An account with this email already exists.',
        'Log in with /api/auth/login or use a different email address.',
        409,
      );
    }

    const validCities = await getValidCities(db);
    const cityNorm = normalizeCity(input.city);
    const matchedCity = validCities.find((c) => c.cityNormalized === cityNorm);
    const canonicalCity = matchedCity ? matchedCity.city : input.city.trim();

    let lat = input.lat ?? null;
    let lng = input.lng ?? null;
    if ((lat === null || lng === null) && matchedCity) {
      const centroid = await getCityCentroidFromDb(db, matchedCity.cityNormalized);
      if (centroid) {
        lat = centroid.lat;
        lng = centroid.lng;
      }
    }

    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(input.password);
    const allergens = normalizeAllergenList(input.allergens);

    await db.insert(users).values({
      id: userId,
      email,
      passwordHash,
      name: input.name.trim(),
      isEvalUser: false,
    });

    await db.insert(profiles).values({
      userId,
      address: input.address.trim(),
      city: canonicalCity,
      lat,
      lng,
      diet: input.diet,
      allergens,
      defaultBudget: input.default_budget,
    });

    const { token } = await createSession(db, userId);

    const res = NextResponse.json(
      {
        user: { id: userId, email, name: input.name.trim() },
        profile: {
          user_id: userId,
          address: input.address.trim(),
          city: canonicalCity,
          lat,
          lng,
          diet: input.diet,
          allergens,
          default_budget: input.default_budget,
        },
      },
      { status: 201 },
    );
    res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
