/**
 * What: GET /api/health readiness check: DB backend, catalog counts, revision and latest migration.
 * Why: Verifies live Neon/PGlite connectivity, seed completeness and that the schema the code
 *      needs is present (Neon production does not migrate at runtime; `npm run seed` does).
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
    const migrations = await db.execute(sql`SELECT max(name) AS latest FROM "__twiggy_migrations"`).catch(() => null);
    const schema = migrations ? extractRows<{ latest?: string | null }>(migrations)[0]?.latest ?? null : null;
    return NextResponse.json({
      ok: true,
      db: process.env.DATABASE_URL ? 'neon' : 'pglite',
      restaurants: rows[0]?.restaurant_count ?? 0,
      dishes: rows[0]?.dish_count ?? 0,
      revision: process.env.APP_REVISION ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      schema,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Database check failed' },
      { status: 500 },
    );
  }
}
