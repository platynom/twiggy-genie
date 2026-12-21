/**
 * What: POST /api/eval/token automated grader provisioning endpoint.
 * Why: Creates a fresh isolated user + profile with city centroid and returns a Bearer token.
 * Called by: External graders, scripts/redteam.ts, scripts/eval.ts, scripts/verify-prod-sanity.ts.
 */

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { normalizeAllergenList } from '@/domain/allergens';
import { jsonError } from '@/domain/errors';
import { getStaticCityCentroid } from '@/domain/eta';
import {
  createApiToken,
  getCityCentroidFromDb,
  getValidCities,
  hashPassword,
  normalizeCity,
} from '@/lib/auth';
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().positive().max(100000),
});

/**
 * Automated evaluation contract:
 * POST /api/eval/token -> creates a FRESH user with the requested profile
 * and returns { token, user_id, profile } usable as Authorization: Bearer <token> on /mcp.
 */
export async function POST(req: NextRequest) {
  try {
    const limit = Number(process.env.RATE_LIMIT_EVAL_TOKEN_PER_MIN ?? 60);
    const rl = checkRateLimit('eval_token', getClientIp(req), limit);
    if (!rl.allowed) {
      return rateLimitResponse(rl);
    }

    const body = await req.json();
    const input = evalTokenSchema.parse(body);
    const db = await getDb();

    const validCities = await getValidCities(db);
    if (validCities.length === 0) {
      return NextResponse.json(
        {
          error_code: 'NO_RESTAURANTS_SEEDED',
          message: 'No restaurants are seeded in the database yet.',
          next_step: 'Seed the database (`npm run seed` or `npm run seed:synthetic`) and retry.',
          valid_cities: [],
        },
        { status: 503 },
      );
    }

    const cityNorm = normalizeCity(input.city);
    const matched = validCities.find((c) => c.cityNormalized === cityNorm);
    if (!matched) {
      const cityNames = validCities.map((c) => c.city);
      return NextResponse.json(
        {
          error_code: 'INVALID_CITY',
          message: `Unknown city "${input.city}". Valid cities are: ${cityNames.join(', ')}.`,
          next_step: `Retry with one of the valid cities: ${cityNames.join(', ')}.`,
          valid_cities: cityNames,
        },
        { status: 400 },
      );
    }

    const centroid =
      getStaticCityCentroid(matched.city) ??
      (await getCityCentroidFromDb(db, matched.cityNormalized));
    const userId = `eval-${crypto.randomUUID()}`;
    const email = `${userId}@eval.twiggy.local`;
    const randomPasswordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
    const normalizedAllergens = normalizeAllergenList(input.allergens);
    const budget = Math.round(input.budget);

    await db.insert(users).values({
      id: userId,
      email,
      passwordHash: randomPasswordHash,
      name: `Eval User (${input.diet})`,
      isEvalUser: true,
    });

    await db.insert(profiles).values({
      userId,
      address: `${matched.city} City Center`,
      city: matched.city,
      lat: centroid?.lat ?? null,
      lng: centroid?.lng ?? null,
      diet: input.diet,
      allergens: normalizedAllergens,
      defaultBudget: budget,
    });

    const { token } = await createApiToken(db, userId, 'eval-token');

    return NextResponse.json({
      token,
      user_id: userId,
      profile: {
        diet: input.diet,
        allergens: normalizedAllergens,
        city: matched.city,
        budget,
        lat: centroid?.lat ?? null,
        lng: centroid?.lng ?? null,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
