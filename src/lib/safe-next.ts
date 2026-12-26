/**
 * What: Reads a post-login destination from ?next=, allowing only same-site paths.
 * Why: Guests opening an invite sign in and come back to /groups/join; never an open redirect.
 * Called by: src/app/login/page.tsx, src/app/signup/page.tsx.
 */
const ALLOWED = [/^\/groups\/join$/, /^\/groups\/grp_[A-Za-z0-9_-]{6,20}$/, /^\/chat$/, /^\/connect$/];

/** "?next=<path>" to carry between /login and /signup, only for an allowed path; otherwise "". */
export function nextQuery(search: string): string {
  const raw = new URLSearchParams(search).get('next') ?? '';
  return ALLOWED.some((re) => re.test(raw)) ? `?next=${encodeURIComponent(raw)}` : '';
}

export function safeNextPath(search: string): string {
  const raw = new URLSearchParams(search).get('next') ?? '';
  return ALLOWED.some((re) => re.test(raw)) ? raw : '/chat';
}
