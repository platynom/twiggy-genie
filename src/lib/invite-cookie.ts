/**
 * What: Short-lived httpOnly cookie that holds an invite secret across a login round-trip.
 * Why: The secret arrives in the link's #fragment (never sent to servers or logs). The join page
 *      hands it to the server once; this cookie keeps it out of URLs, localStorage and scripts
 *      while the guest signs in. It is cleared on join and expires after 30 minutes.
 * Called by: src/app/api/groups/invites/*, src/app/api/groups/join/route.ts.
 */
export const INVITE_COOKIE = 'twiggy_invite';
export function inviteCookieOptions(maxAgeSec = 30 * 60) {
  return { httpOnly: true, sameSite: 'lax' as const, path: '/api/groups', secure: process.env.NODE_ENV === 'production', maxAge: maxAgeSec };
}
