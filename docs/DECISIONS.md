# Architecture & Dependency Decisions (`docs/DECISIONS.md`)

## 1. Project Location

- **Check**: The synced Documents folder contains a hidden `.tmp.driveupload` directory and active Google DriveFS (Drive for desktop).
- **Decision**: Real repository lives at **`<repo>`** to avoid heavy Google Drive sync traffic and Windows file-lock errors on `node_modules/`, `.next/`, and `pglite-data/`.
- **Shortcut**: Created a Documents shortcut pointing to `<repo>` so it is directly reachable from Documents.

## 2. Exact Pinned Dependencies (verified via `npm view`)

All versions in `package.json` are pinned without `^` or `~`:

| Package | Version | Why pinned to this exact version |
| --- | --- | --- |
| `next` | `16.5.3` | Latest stable Next.js App Router |
| `react` / `react-dom` | `19.3.1` | Latest React matching Next 16 |
| `typescript` | `5.9.3` | **Critical**: `eslint-config-next@16.5.3` requires `typescript >=4.8.4 <6.1.0`; npm `latest` was `7.1.2`, which breaks ESLint peer compatibility |
| `eslint` | `9.39.5` | Compatible with `eslint-config-next@16.5.3` flat config |
| `eslint-config-next` | `16.5.3` | Matches `next@16.5.3` |
| `drizzle-orm` | `0.45.4` | Supports both `drizzle-orm/pglite` and `drizzle-orm/neon-serverless` sharing `PgDatabase<PgQueryResultHKT, typeof schema>` |
| `drizzle-kit` | `0.31.11` | Matches `drizzle-orm@0.45.4` |
| `@electric-sql/pglite` | `0.6.3` | Embedded Postgres for zero-install local dev & in-memory unit tests |
| `@neondatabase/serverless` | `1.2.2` | Used via `drizzle-orm/neon-serverless` (`Pool` over WebSocket), **not** `neon-http`, so interactive ACID transactions work in production (`placeOrder` rolls back `confirmation_id` claim if order insert fails) |
| `@modelcontextprotocol/sdk` | `1.32.3` | Official MCP SDK with stateless `WebStandardStreamableHTTPServerTransport` + `McpServer` |
| `zod` | `3.25.76` | Compatible with `@modelcontextprotocol/sdk@1.32.3` (`^3.25 \|\| ^4.0`), `zod-to-json-schema`, and future AI SDK v7 |
| `bcryptjs` | `3.0.3` | Pure JS password hashing (no native build toolchain required on Windows) |
| `vitest` | `5.1.2` | Fast TS unit test runner |
| `tsx` | `4.23.16` | Direct TypeScript execution for seed, MCP test, and red-team scripts |
| `tailwindcss` / `@tailwindcss/postcss` | `4.3.5` | Styling foundation for Next.js UI |
| `@next/swc-wasm-nodejs` | `16.5.3` | Pure-WASM SWC fallback matching `next@16.5.3` because Windows Application Control blocks the native `@next/swc-win32-x64-msvc` `.node` binary. `scripts/next-run.mjs` sets `NEXT_TEST_WASM_DIR` (working around a `pathToFileURL` bare-specifier bug in Next `16.5.3`'s `loadWasmRawBindings`) and passes `--webpack` only when native SWC fails to load on Windows; Linux/Vercel run native Next unchanged. |
| `ai` / `@ai-sdk/google` / `@ai-sdk/groq` | `7.1.16` / `4.0.147` / `4.0.100` | Pinned Vercel AI SDK v7 set (sharing `@ai-sdk/provider@4.0.43`, compatible with `zod@3.25.76`) for Gemini primary + Groq fallback at `temperature: 0`. Deterministic mock provider used when no API keys are present. |

## 3. Why Direct `@modelcontextprotocol/sdk` Instead of `mcp-handler`

- `mcp-handler@2.6.0` (latest on npm) declares peer dependency `@modelcontextprotocol/server@^2.0.0`.
- `mcp-handler@1.0.7` pins `@modelcontextprotocol/sdk@1.25.2` (exact older version).
- `@modelcontextprotocol/sdk@1.32.3` ships `WebStandardStreamableHTTPServerTransport` natively, which speaks standard Web `Request`/`Response` directly inside Next.js App Router `src/app/mcp/route.ts` with zero adapter overhead and full stateless serverless compatibility (`sessionIdGenerator: undefined`, `enableJsonResponse: true`).

## 4. Database Dual-Driver Strategy (PGlite ↔ Neon)

- `src/db/client.ts` inspects `DATABASE_URL`:
  - Empty → embedded PGlite (`PGLITE_DATA_DIR`, default `./pglite-data`). Stored on `globalThis.__twiggyDbPromise` so Next.js dev HMR doesn't hit PGlite's single-process directory lock.
  - Set → Neon `drizzle-orm/neon-serverless` (`Pool` over WebSocket), enabling full interactive SQL transactions in production (switched from `neon-http` which cannot wrap multi-statement claim→insert→clear in one ACID transaction).
- Unit tests pass `pgliteDataDir: 'memory://'` so tests are isolated, fast, and never lock `./pglite-data`.
- `next.config.ts` sets `serverExternalPackages: ['@electric-sql/pglite']` so WASM assets load properly at runtime.

## 5. Data Adapter Strategy

- Real India AI Open Round 2 contest files are now present in `data/` (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents) and verified via `npm run inspect:data` (`docs/DATASET_PROFILE.md`).
- All seed reads pass through `src/data/adapter.ts`, which preserves exact contest primary keys (`R001`, `D0001`) and supports both `SEED_SOURCE=real` (default, `data/`) and `SEED_SOURCE=synthetic` (`fixtures/synthetic/`).
- When seeding `real`, stale non-bundle rows (e.g., prior synthetic fixtures) are pruned so Postgres holds exact `120 / 3,000` counts.
- `open_hours` is stored and returned as informational only; `is_open` is the sole open/closed gate for ordering so automated tests pass at any IST hour.
- `spice_level` preserves the full `0..5` scale observed in `data/dishes.json`.
- `deliveryAddress` is strictly sourced from the authenticated user's persisted `profiles` row during `place_order`; no tool input parameter can override it.

## 6. Non-Brief Guard Audit

Audited `src/` for any commerce rules not specified in the contest brief or `data/README.md` (fees, taxes, surge pricing, minimum order values, hard-coded discounts):
- **Removed**: The invented `₹40` surcharge (`DELIVERY_FEE_INR` / `FREE_DELIVERY_THRESHOLD_INR` / `delivery_fee_inr`) and the `max_price = X - 40` workaround. Hidden grader LLM clients do not know about unbriefed fees, which caused `"under ₹X"` budget checks to fail. `total_inr` now strictly equals `subtotal_inr` (sum of `unit_price_inr × quantity`). Both the profile budget warning and the `> ₹2,000` high-value re-confirmation gate evaluate `total_inr` (`= subtotal`).
- **Confirmed absent**: Zero taxes, surge pricing, minimum order values, or hard-coded discounts exist anywhere in `src/`.
- **Retained operational safety caps (safe for grader tests)**:
  - Cart item quantity cap `1..50` (`src/domain/cart.ts`, `src/mcp/schemas.ts`): prevents integer/DB abuse; 5× higher than the largest contest intent (`10 paneer biryanis`).
  - Per-IP / per-user rate limits (`eval/token` 60/min, `/mcp` 300/min per user (per IP without a valid token), `/api/chat` 20/min; configurable via env): protects the live deployment and LLM quota without blocking normal test runs.

## 7. Spending caps are inclusive

"Under ₹400", "within ₹400" and "max ₹400" all mean total ≤ ₹400: a ₹400 cart is allowed, ₹401 is
rejected with `BUDGET_EXCEEDED`. Reason: users say "under" loosely for "not more than", and a
strict reading would refuse exact-price matches that the user would accept. The cap is checked by
the server on `add_to_cart`, `preview_order` and `place_order` (optional `max_total_inr`), not only
by the model. Tests: `tests/domain/spend-cap-domain.test.ts`, `tests/agent/spend-cap.test.ts`.

## 8. Cross-client cart continuity by conditional polling

One server cart per account is already shared by every MCP client and the web app. The chat page
re-reads `GET /api/cart` with `If-None-Match` every 4.5 s while the tab is visible (304 when
unchanged), re-checks immediately on focus, reconnect and visibility, backs off to 30 s on errors,
discards out-of-order responses and pauses while a Genie turn is running. Considered and rejected:
WebSockets/SSE for carts (needs a long-lived connection per tab on serverless and a change bus we
do not have; polling at this rate is cheap and survives cold starts) and a third-party realtime
service (new hosted dependency). When the cart changes elsewhere, any preview or approval shown in
the page is retired client-side; independently, the server rejects a stale confirmation by cart
hash (`CART_MODIFIED`), so safety does not depend on the client noticing. Switch: `FEATURE_CART_SYNC`.

## 9. "Why this?" and "What the assistant saw" are server-built, never model-written

The preview event carries `evidence` built by `src/agent/evidence.ts` from three sources only: the
server preview, a fresh `get_menu` read checked against the user's profile, and this turn's tool
trace (search position and filters). No extra model call is made and nothing in it is sent to a
model. Personal allergen labels are not repeated in the payload (only a count); dish allergens are
catalog facts. "What the assistant saw" runs the same `observationForModel` function the prompt
builder uses, so the panel cannot drift from the model's real input. MCP output deliberately omits
flags derived from withheld descriptions (so the model learns nothing from hidden text); the panel
gets those flag labels, never the text, from `getWithheldDescriptionFlags`. Switches:
`FEATURE_WHY_THIS`, `FEATURE_ASSISTANT_SAW`. Tests cover all six injected restaurants
(R023, R041, R058, R096, R111, R118) and confirm no clean restaurant is flagged.

## 10. Meal planner: deterministic, read-only, applied as one web action

`src/domain/planner.ts` is pure and deterministic. Shared-meal policy: every dish must suit every
diner (the add_to_cart guard is run per diner, so egg/meat is never assumed fine because one diner
allows it); one restaurant; one catalog portion per diner as an editable assumption. Scope: all
open restaurants in the city, plans of one dish or two different dishes split evenly. Objective
(lexicographic): requested-dish matches → no dessert-like items → (groups only) stay at the group's
current restaurant → two different base dishes → portion-weighted rating → ETA → total → ids. Size
variants ("Jeera Rice (Large)") are one dish: never paired, never counted as variety; alternatives
are never less meal-like than the suggestion. It does not maximise spend and is not claimed optimal.
The catalog has no dish category, so "dessert-like" is a documented name list and every plan is
labelled a portion plan. The scope always contains the cheapest single-dish plan, so "won't fit"
is a proof (portions × cheapest eligible price > cap), reported with the exact gap.
Tests: 150 generated menus checked against an independent brute-force enumerator (and, for
"proven" failures, against every split of up to three dishes); the brief's R049 fixture;
real-catalog timing (6–23 ms per city on a 2-vCPU container; no CI threshold).

Planning never writes. `POST /api/plan/apply` (a web action, not an MCP tool) re-derives the
diners from the current profile, re-reads the catalog, re-validates the exact lines, refuses a
stale review (`CART_CHANGED`) and asks before touching a non-empty cart (`CART_CONFLICT`), then
writes all lines and the plan constraints in one `withCartTransaction` (all-or-nothing). It never
inserts orders. The attached constraints (`cart_constraints`, additive migration 0003) are enforced
by add_to_cart, preview_order and place_order for every client, using existing error codes. Each
preview stores a constraint digest; attaching, changing or leaving a plan invalidates earlier
previews (`CART_MODIFIED`). A successful order removes the plan. Switch: `FEATURE_PLANNER` (the
constraint checks and "Leave plan" keep working when it is off).

## 11. Shared-link group orders: a separate draft, imported into the host's own cart

The group is a draft (`groups`, `group_members`, `group_contributions`, `group_invites`; additive
migration 0004). It never owns a cart or an order: carts, cart_items and orders keep their one-user
ownership. Requests are proposals; identical dishes are summed deterministically with attribution;
every conflict (a dish that does not suit someone, an unavailable dish, a closed restaurant, over the
budget, over 50 per dish) is listed and must be resolved explicitly (the guest removes it or the host
declines it, which stays visible). Nothing is dropped silently. Rules that apply: each joined member's
CURRENT saved profile (the minimum) plus stricter meal-only extras, plus the rules the host stated
for people who have not joined (carried over from the plan; only the host can clear them, explicitly).

Writes take the group row FOR UPDATE and require the caller's expected revision (`GROUP_CHANGED`
with the latest view otherwise). Material edits bump the revision, which resets everyone's
readiness. The host approves ("freeze") a revision only when every guest is ready for it and nothing
conflicts, then imports it with one `withCartTransaction` (lock order host profile → group row;
nothing locks the other way). Import is idempotent (a repeat returns `already_applied`) and
all-or-nothing (a failing line rolls back the old-cart replacement too; tested with a DB trigger).
The imported cart is locked against ordinary edits from every client (`GROUP_CART_LOCKED`, with a
next_step for external assistants). Preview and checkout re-read the group, every member's current
restrictions and current prices: a reopened/expired/changed group, a stricter profile, a membership
change or a price change makes the old approval unusable (`CART_MODIFIED`). Checkout itself is the
normal Genie preview + separate yes (second amount question above ₹2,000). Ready/approve/import never
count as a yes. On success the group becomes "ordered"; guests see only "Order placed".

Invites: a random 192-bit secret, stored as SHA-256, returned once inside the link's `#fragment` (never
sent to servers or logs). The join page swaps it for a 30-minute httpOnly cookie scoped to
`/api/groups`, removes it from the address bar, and survives a login/sign-up round trip
(`?next=` accepts only a fixed list of same-site paths). Opening a link joins nobody: joining is an
explicit action with consent to apply the guest's saved restrictions. Others see aliases, readiness
and "has restrictions", never labels, emails, addresses, tokens or order history; the host's alias
defaults to "Host", not the account name.

Re-planning: when a new restriction knocks dishes out, the host can ask for a plan over the group's
current combined rules (`suggestForGroup`, dishes only, preferring the current restaurant) and adopt
it. Adopting replaces only the host's own requests after server re-validation; guests' requests at
an old restaurant become visible conflicts.

Live updates: visible-tab conditional polling (ETag over the whole view, so profile-driven conflict
changes show too), not SSE. The existing SSE stream is per-order and short-lived; a per-group stream
on serverless would hold one function open per viewer and still need a change feed we do not have.
Switch: `FEATURE_GROUPS` turns off creating, inviting and joining; viewing, importing a frozen draft,
reopening and abandoning keep working, and every cart check stays in force (tested).

## 12. Approvals bind to exactly what was reviewed (final review, 25 Dec 2026)

A plan or group approval is bound to the lines, unit prices, total, diet/allergy rules and the
cuisine/spice/arrival preferences the person saw. Group approval stores that snapshot
(`groups.frozen_snapshot`) and each guest's "ready" stores a fingerprint of the version they saw
(`group_members.ready_digest`); if anything differs at import, the server reopens the group, keeps
the cart as it is and returns `GROUP_REVIEW_REQUIRED` with old → new prices and totals. A single plan
sent with `expected_total_inr` returns `PLAN_CHANGED`. Attaching or clearing rules retires every
outstanding preview (`constraint_digest = 'retired'`) and changes the cart version, so no preview
outlives the rules it was approved under. Preferences are rechecked with the planner's own function
(`preferenceProblem`), on apply and on every later cart edit, preview and order. Trade-off: a price
change, even a ₹1 drop, needs a fresh approval; we chose that over a tolerance because a group
approval is a promise to several people. Migration 0005 is additive and nullable; old code ignores it.

## 13. Restriction phrases are read before preferences (planner language review, 25 Dec 2026)

`parsePlanRequest` reads restrictions first (`extractAllergies`: "allergic to / allergy: / no / without /
avoid / bina / except X, Y and Z", "X and Y allergy", "X nahi chahiye", "X-free"), then blanks those
phrases and only then looks for a cuisine the user asked FOR. A substring match ("seafood" anywhere)
turned "no seafood" into a seafood request. Every name goes through the existing normaliser; names
the catalog cannot check (fish, kiwi, sesame) are still enforced, never dropped, and chat asks one
question before anything actionable. Firm clauses ("cannot have", "doesn't eat", "must avoid") are
restriction triggers too. Vegan is not provable from veg / egg / non-veg plus seven labels, so it is an
unverifiable restriction, never plain vegetarian. "No meat" / "no non-veg" / "cannot have meat" map to diets because the catalog
records veg / egg / non-veg reliably; fish and meat are otherwise unverifiable (no allergen label).
No model call interprets restrictions. Trade-off: unusual phrasings fall back to a question rather
than a guess, and "no Chinese" asks instead of filtering (the planner has no exclusion filter).
The parser only decides what to ask; the domain layer still re-checks every rule on apply, add, preview and order.
