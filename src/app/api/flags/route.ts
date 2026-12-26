/**
 * What: GET /api/flags — which optional UI features are switched on (no user data).
 * Why: Lets client pages hide disabled features; the server routes check the same flags.
 * Called by: src/app/chat/page.tsx, src/app/connect/page.tsx.
 */
import { NextResponse } from 'next/server';
import { allFlags } from '@/lib/flags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json(allFlags(), { headers: { 'Cache-Control': 'no-store' } });
}
