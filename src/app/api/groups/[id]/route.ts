/**
 * What: GET /api/groups/[id] — the member-only group view, with ETag/304 for polling.
 * Why: Hosts and guests poll this while the tab is visible; non-members get 404.
 * Called by: src/app/groups/[id]/page.tsx.
 */
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getGroupView } from '@/domain/groups';
import { noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return withPlanAuth(req, async (ctx) => {
    const view = await getGroupView(ctx, id);
    // The view includes conflicts computed from members' CURRENT profiles, so hash the whole view.
    const etag = `"${crypto.createHash('sha256').update(JSON.stringify(view)).digest('hex').slice(0, 24)}"`;
    if (req.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'private, no-cache' } });
    return noStore({ ...view, view_version: etag.slice(1, -1) }, { headers: { ETag: etag } });
  }, 'group_poll');
}
