/**
 * What: POST /api/eval/token automated grader provisioning endpoint.
 * Why: Creates a fresh isolated user + profile with city centroid and returns a Bearer token.
 * Called by: External graders, scripts/redteam.ts, scripts/eval.ts, scripts/verify-prod-sanity.ts.
 */

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { profiles, users } from '@/db/schema';
import { findUnrecognizedAllergens, normalizeAllergenList } from '@/domain/allergens';
import { DomainError, jsonError } from '@/domain/errors';
import type { DietType } from '@/data/types';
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

const diets = new Map<string, DietType>([
  ['vegetarian', 'veg'], ['veg', 'veg'], ['pure veg', 'veg'],
  ['non-veg', 'nonveg'], ['non veg', 'nonveg'], ['nonveg', 'nonveg'], ['non-vegetarian', 'nonveg'],
  ['egg', 'eggetarian'], ['eggetarian', 'eggetarian'], ['eggitarian', 'eggetarian'],
  ['jain', 'jain'],
]);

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

    const body = await req.json().catch(() => {
      throw new DomainError('INVALID_JSON', 'Request body must be valid JSON.', 'Send a JSON profile.');
    });
    const diet = diets.get(typeof body?.diet === 'string' ? normalizeCity(body.diet) : '');
    if (!diet) {
      throw new DomainError('INVALID_DIET', 'Valid diets are veg, jain, eggetarian and nonveg.',
        'Set diet to one of: veg, jain, eggetarian, nonveg.');
    }

    const rawBudget = body.budget;
    const budget = rawBudget === undefined ? 500
      : typeof rawBudget === 'number' || (typeof rawBudget === 'string' && rawBudget.trim())
        ? Number(rawBudget)
        : NaN;
    if (!Number.isFinite(budget) || budget < 0) {
      throw new DomainError('INVALID_BUDGET', 'Budget must be a non-negative number.',
        'Provide a non-negative budget or omit it to use 500.', 422);
    }

    const rawAllergens = Array.isArray(body.allergens) ? body.allergens : [body.allergens];
    const allergens = normalizeAllergenList(
      rawAllergens.flatMap((item: unknown) => typeof item === 'string' ? item.split(',') : []),
    );
    const requestedCity = typeof body.city === 'string' ? body.city.trim().replace(/\s+/g, ' ') : '';
    const db = await getDb();
    const cityNorm = normalizeCity(requestedCity);
    const validCities = await getValidCities(db);
    const matched = validCities.find((c) => c.cityNormalized === cityNorm);
    const city = matched?.city ?? requestedCity;
    const centroid = matched
      ? getStaticCityCentroid(city) ?? await getCityCentroidFromDb(db, cityNorm)
      : null;

    const userId = `eval-${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
    const lat = centroid?.lat ?? null;
    const lng = centroid?.lng ?? null;
    const token = await db.transaction(async (tx) => {
      await tx.insert(users).values({
        id: userId,
        email: `${userId}@eval.twiggy.local`,
        passwordHash,
        name: `Eval User (${diet})`,
        isEvalUser: true,
      });
      await tx.insert(profiles).values({
        userId, address: `${city} City Center`, city, lat, lng, diet, allergens, defaultBudget: budget,
      });
      return (await createApiToken(tx, userId, 'eval-token')).token;
    });

    return NextResponse.json({
      token,
      user_id: userId,
      profile: { diet, allergens, city, budget, lat, lng },
      // Still enforced as exact matches; surfaced so callers can spot misspellings.
      unrecognized_allergens: findUnrecognizedAllergens(allergens),
    });
  } catch (err) {
    return jsonError(err);
  }
}
