/**
 * What: POST /api/groups/join — explicit join with alias and consent, using the held invite.
 * Why: A link alone never makes someone a member or host. Clears the invite cookie on success.
 * Called by: src/app/groups/join/page.tsx.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { DomainError } from '@/domain/errors';
import { joinGroup } from '@/domain/groups';
import { isEnabled } from '@/lib/flags';
import { INVITE_COOKIE } from '@/lib/invite-cookie';
import { groupsDisabled, noStore, withPlanAuth } from '@/lib/plan-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  alias: z.string().trim().min(1).max(24),
  use_profile_restrictions: z.boolean(),
  extra_diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).nullable().optional(),
  extra_allergens: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});

export async function POST(req: NextRequest) {
  if (!isEnabled('groups')) return groupsDisabled();
  return withPlanAuth(req, async (ctx) => {
    const token = req.cookies.get(INVITE_COOKIE)?.value;
    if (!token) throw new DomainError('INVITE_INVALID', 'No invite is waiting for this browser.', 'Open the invite link again.', 404);
    const result = await joinGroup(ctx, token, schema.parse(await req.json().catch(() => ({}))));
    const res = noStore(result);
    res.cookies.delete({ name: INVITE_COOKIE, path: '/api/groups' });
    return res;
  }, 'group_user');
}
