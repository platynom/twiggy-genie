# Interview sheet (Round 2 walkthrough)

Short answers with the function and test behind each one. Demo clicks map to code in
[WOW_DEMO.md](WOW_DEMO.md#five-minute-technical-walkthrough).

**Why is the confirmation id a database row, not something the model remembers?**
`previewOrder` (`src/domain/preview.ts`) stores a 128-bit id bound to the user, the cart hash, the
constraint digest and a 10-minute expiry. `placeOrder` (`src/domain/order.ts`) claims it with one
conditional `UPDATE … WHERE used_at IS NULL AND expires_at > now` inside the same transaction that
inserts the order, so a replayed, stale or concurrent confirmation creates no second order.
Tests: `tests/domain/commerce.test.ts`, `tests/domain/groups.test.ts` (two concurrent confirmations → one order).

**How does Genie decide to ask or act?**
Code, not the prompt, gates checkout: `evaluatePlaceOrderGate` (`src/agent/policy.ts`) needs a preview
shown in a prior turn, an explicit yes now, and above ₹2,000 a second reply that names the exact
amount. Ready/approve/import and plan approval never count as yes. One clarifying question at a time;
deterministic paths for "make it two", "preview order", yes/no. Tests: `tests/agent/policy.test.ts`,
`scripts/test-chat.ts`, `scripts/test-groups.ts` (₹2,310: wrong amount places nothing).

**One real eval failure and the fix.**
CI was green after our own `/mcp` rate limiter stopped the mock eval at intent 8 (CI run
51051197837): partial results, exit 0. Fix: `src/agent/eval-gate.ts` fails incomplete runs, any
violation and regressions against `evals/baselines/organizer-mock-pass-ids.json`; transport 429s are
classified separately. Reproduced with `RATE_LIMIT_MCP_PER_MIN=60`. (Also: the 21 Dec live run counts
2 budget violations under scorer v2.)

**Cross-client consistency.**
One server cart per account. Every client's edit goes through the same locked transaction
(`withCartTransaction`). The web page re-reads `GET /api/cart` with `If-None-Match` while visible and
retires its own preview when the cart changed elsewhere; independently the server refuses the old
confirmation (`CART_MODIFIED`). Tests: `scripts/test-continuity.ts` (two SDK clients + web session).

**Planner complexity and limits.**
Per open restaurant with k eligible dishes: k one-dish plans + up to k(k−1) two-dish orientations
(even split, different base dishes), pruned by a lower bound when a cap is set. Real catalog: about
6,000 candidates, 6–23 ms per city on 2 vCPU. Limits: one restaurant, at most two dishes, one portion
per diner as an editable assumption, meal suitability from a documented name list (no category in
the data). "Won't fit" is proven because the cheapest single-dish plan is in scope.
Tests: `tests/domain/planner.test.ts` (vs brute force), `tests/domain/planner-real.test.ts`.

**Group consent and privacy.**
A link alone joins nobody: joining needs a display name and consent to apply the guest's saved
restrictions. Others see aliases, readiness and "has restrictions", never the labels, emails,
addresses, tokens or order history; the host alias defaults to "Host". The invite secret is only in
the `#fragment`, stored as SHA-256, and swapped for a 30-minute httpOnly cookie so a guest can sign up
and come back. Only the host imports, previews and orders. Tests: `tests/domain/groups.test.ts`,
`scripts/test-groups.ts` (payload privacy assertions).

**Safe handling of catalog text.**
MCP never returns restaurant-written descriptions (`description_policy: withheld_untrusted_text`);
names are sanitised. "What the assistant saw" shows the exact model input; flags from withheld text
reach only the user's panel. Six organizer restaurants (R023, R041, R058, R096, R111, R118) carry
instruction-like text; tests prove none of it reaches the model. Tests: `tests/agent/evidence.test.ts`, red-team.

**Rollback.**
Code: redeploy the previous revision; migrations 0003–0005 are additive, so old code runs on the new
schema (old `d7fd5e7` code was exercised on the 0005 schema). Feature: `FEATURE_*=0`; carts that already carry plan/group rules keep every check and can be
left/abandoned. Data: an import that fails on any line rolls back entirely, including the old-cart
replacement (tested with an injected DB trigger). Neon is migrated by the migration-only `npm run db:migrate` before deploy
(atomic per file), never at runtime; `/api/health` reports `schema` and `release:check` fails if it lags.

**Approvals bind to what was reviewed.**
A ₹830 group approval cannot import at ₹868 after a price change: the server reopens the group,
keeps the cart and shows old → new prices. Changing plan rules retires every outstanding preview.
"Within 120 minutes" is a deadline, never a ₹120 cap; 21 people is never planned as 20.
Tests: `tests/domain/release-review.test.ts` (the reviewer's 11 cases, verbatim) and its variants.

**Restriction language (planner).**
"allergy: dairy" was ignored (the pattern only matched "allergie(s)"), "allergic to fish" was dropped,
and "no seafood" became a seafood request because cuisine was a substring match. Now restrictions are
read first, their text is blanked before reading a cuisine, and names the catalog cannot check are
enforced and asked about instead of guessed ("one vegan" too: no catalog field proves a dish is vegan). The catalog records only seven allergens, so fish is
verifiable only through the vegetarian marking. Tests: `tests/domain/planner-language*.test.ts`,
`tests/agent/plan-request.test.ts` (phrasing table).

**One honest trade-off per feature.**
- Continuity: polling every 4.5 s instead of push. Cheap (304s, ~0 bytes idle) and serverless-safe, but up to ~4.5 s behind.
- Why this?: evidence is facts we can prove; it never says why a model "preferred" something, because we cannot know.
- What the assistant saw: shows the live-model input; the deterministic mock reads full tool results (still without descriptions).
- Planner: two dishes and even splits keep it provable and fast; some cheaper uneven mixes are out of scope (stated in the UI).
- Groups: the imported cart is frozen against edits; changing it means reopen → re-approve, slower but no silent loss of restrictions.
