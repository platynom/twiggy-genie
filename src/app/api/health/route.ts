/**
 * What: GET /api/health readiness check reporting DB backend and restaurant count.
 * Why: Verifies live Neon/PGlite connectivity and seed completeness in one call.
 * Called by: Deploy verification, uptime checks.
 */

import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { extractRows, getDb } from '@/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute(sql`
      SELECT (SELECT COUNT(*)::int FROM restaurants) AS restaurant_count,
             (SELECT COUNT(*)::int FROM dishes) AS dish_count
    `);
    const rows = extractRows<{ restaurant_count?: number; dish_count?: number }>(res);
    return NextResponse.json({
      ok: true,
      db: process.env.DATABASE_URL ? 'neon' : 'pglite',
      restaurants: rows[0]?.restaurant_count ?? 0,
      dishes: rows[0]?.dish_count ?? 0,
      revision: process.env.APP_REVISION ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Database check failed' },
      { status: 500 },
    );
  }
}
