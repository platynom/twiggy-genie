import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute(sql`SELECT COUNT(*)::int AS restaurant_count FROM restaurants`);
    const rows = res.rows as Array<{ restaurant_count?: number }>;
    return NextResponse.json({
      ok: true,
      db: process.env.DATABASE_URL ? 'neon' : 'pglite',
      restaurants: rows[0]?.restaurant_count ?? 0,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Database check failed' },
      { status: 500 },
    );
  }
}
