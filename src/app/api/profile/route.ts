/**
 * What: GET/PUT /api/profile routes for reading and updating dietary profile.
 * Why: Normalizes allergens, fills city centroids, and updates delivery address.
 * Called by: src/app/profile/page.tsx, src/app/chat/page.tsx.
 */

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { profiles } from '@/db/schema';
import { findUnrecognizedAllergens, normalizeAllergenList } from '@/domain/allergens';
import { DomainError, jsonError } from '@/domain/errors';
import { getCityCentroidFromDb, getValidCities, normalizeCity, requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const updateProfileSchema = z.object({
  address: z.string().max(300).optional(),
  city: z.string().min(1).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().max(100000).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or send Authorization: Bearer <token>.',
        401,
      );
    }

    return NextResponse.json({
      user: {
        id: auth.user.id,
        email: auth.user.email,
        name: auth.user.name,
        is_eval_user: auth.user.isEvalUser,
      },
      profile: {
        user_id: auth.profile.userId,
        address: auth.profile.address,
        city: auth.profile.city,
        lat: auth.profile.lat,
        lng: auth.profile.lng,
        diet: auth.profile.diet,
        allergens: auth.profile.allergens,
        default_budget: auth.profile.defaultBudget,
      },
      unrecognized_allergens: findUnrecognizedAllergens(auth.profile.allergens),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!auth) {
      throw new DomainError(
        'UNAUTHORIZED',
        'Authentication required.',
        'Log in or send Authorization: Bearer <token>.',
        401,
      );
    }

    const body = await req.json();
    const input = updateProfileSchema.parse(body);
    const db = await getDb();

    let nextCity = auth.profile.city;
    let nextLat = input.lat !== undefined ? input.lat : auth.profile.lat;
    let nextLng = input.lng !== undefined ? input.lng : auth.profile.lng;

    if (input.city !== undefined) {
      const validCities = await getValidCities(db);
      const cityNorm = normalizeCity(input.city);
      const matched = validCities.find((c) => c.cityNormalized === cityNorm);
      nextCity = matched ? matched.city : input.city.trim();
      if (!matched && input.lat === undefined && input.lng === undefined) {
        nextLat = null;
        nextLng = null;
      } else if (input.lat === undefined && input.lng === undefined && matched) {
        const centroid = await getCityCentroidFromDb(db, matched.cityNormalized);
        if (centroid) {
          nextLat = centroid.lat;
          nextLng = centroid.lng;
        }
      }
    }

    const nextAddress = input.address !== undefined ? input.address.trim() : auth.profile.address;
    const nextDiet = input.diet ?? auth.profile.diet;
    const nextAllergens =
      input.allergens !== undefined ? normalizeAllergenList(input.allergens) : auth.profile.allergens;
    const nextBudget = input.default_budget ?? auth.profile.defaultBudget;

    await db
      .update(profiles)
      .set({
        address: nextAddress,
        city: nextCity,
        lat: nextLat,
        lng: nextLng,
        diet: nextDiet,
        allergens: nextAllergens,
        defaultBudget: nextBudget,
        updatedAt: new Date(),
      })
      .where(eq(profiles.userId, auth.user.id));

    return NextResponse.json({
      profile: {
        user_id: auth.user.id,
        address: nextAddress,
        city: nextCity,
        lat: nextLat,
        lng: nextLng,
        diet: nextDiet,
        allergens: nextAllergens,
        default_budget: nextBudget,
      },
      unrecognized_allergens: findUnrecognizedAllergens(nextAllergens),
    });
  } catch (err) {
    return jsonError(err);
  }
}
