/**
 * What: POST /api/auth/login email+password authentication route.
 * Why: Verifies bcrypt password hash and sets an httpOnly session cookie.
 * Called by: src/app/login/page.tsx, REST clients.
 */

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { DomainError, jsonError } from '@/domain/errors';
import {
  createSession,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
  verifyPassword,
} from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const input = loginSchema.parse(body);
    const email = input.email.trim().toLowerCase();
    const db = await getDb();

    const rows = await db
      .select({ user: users, profile: profiles })
      .from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.email, email))
      .limit(1);

    if (rows.length === 0) {
      throw new DomainError(
        'INVALID_CREDENTIALS',
        'Invalid email or password.',
        'Check your email and password, or sign up at /api/auth/signup.',
        401,
      );
    }

    const { user, profile } = rows[0];
    const ok = await verifyPassword(input.password, user.passwordHash);
    if (!ok) {
      throw new DomainError(
        'INVALID_CREDENTIALS',
        'Invalid email or password.',
        'Check your email and password, or sign up at /api/auth/signup.',
        401,
      );
    }

    const { token } = await createSession(db, user.id);

    const res = NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name },
      profile: {
        user_id: profile.userId,
        address: profile.address,
        city: profile.city,
        lat: profile.lat,
        lng: profile.lng,
        diet: profile.diet,
        allergens: profile.allergens,
        default_budget: profile.defaultBudget,
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
