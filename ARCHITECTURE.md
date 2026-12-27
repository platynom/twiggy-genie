# Architecture (`ARCHITECTURE.md`)

## System Overview

```mermaid
flowchart TD
    UI["Web UI (/chat, /profile, /login, /signup, /connect, /groups/*)"] --> ChatAPI["POST /api/chat (SSE)"]
    UI --> RestAPI["Commerce REST API (/api/*)"]
    UI --> WebActions["Web actions: /api/plan/*, /api/groups/* (not MCP tools)"]
    UI -. "GET /api/cart If-None-Match (visible tab, 4.5 s)" .-> RestAPI
    ChatAPI --> Planner["Deterministic planner (src/domain/planner.ts)"]
    WebActions --> Planner
    WebActions --> Groups["Group drafts (src/domain/groups.ts)"]
    Planner --> Domain
    Groups --> Domain
    External["External Grader / Claude / Cursor / Inspector"] --> MCP["POST /mcp (Stateless Streamable HTTP)"]
    EvalAPI["POST /api/eval/token"] --> Auth["Auth & Rate Limiter (src/lib/*)"]
    ChatAPI --> Agent["Genie Agent Loop (src/agent/loop.ts)"]
    ChatAPI --> Limits["Stored order limit (spend_limits, src/domain/spend-limit.ts)"]
    Agent --> LLM["Gemini via Vercel AI SDK (src/agent/providers.ts): proposes the next tool call"]
    Agent --> Guards2["Request guards (src/agent/request-guards.ts): ask on vague requests, menu-grounded adds, substitute consent, no repeated calls"]
    Agent --> Policy["Code-Level Confirmation Gate (src/agent/policy.ts)"]
    UI -. "SSE /api/orders/[id]/stream" .-> RestAPI
    Eval["Eval harness (scripts/eval.ts, scripts/eval-external.ts)"] --> MCP
    Eval --> EvalAPI
    Agent --> MCPClient["MCP Client (StreamableHTTPClientTransport)"]
    MCPClient --> MCP
    MCP --> Auth
    RestAPI --> Auth
    Auth --> Domain["Domain Service Layer (src/domain/*)"]
    Domain --> Guards["Diet / Allergen / Fail-Closed / Sanitizer"]
    Domain --> Constraints["Cart constraints: plan & group rules, edit lock, preview digest"]
    Domain --> Sim["Clock-Injectable ETA & Order Simulator"]
    Domain --> DB["Postgres (PGlite local / Neon serverless Pool prod)"]
    Domain --> Limits
```

**Where decisions are made.**
- **The model (Gemini) only proposes** the next tool call or a reply.
- **Code in the agent loop decides** four things around it:
  - whether to ask instead of acting (vague request)
  - whether a proposed dish is allowed to be added (it must have come from a tool this turn and match what the user named, or the user must accept it as an alternative)
  - whether a confirmation may become `place_order`
  - which spending limit is sent
- **The domain layer is the authority** for everything that must never be wrong: diet, allergens, open status, the strictest spending limit, the preview hash and confirmation expiry, and single use. It sits under both REST and MCP, so an external client that ignores every description still cannot break these rules.

## Layers & Single Source of Truth

| Layer | Path | Responsibility |
| --- | --- | --- |
| **Data Adapter** | `src/data/` | Maps raw dataset JSON/CSV files into canonical types (`CanonicalRestaurant`, `CanonicalDish`, `CanonicalIntent`). Swapping in the real contest files edits **one file** (`adapter.ts`). |
| **Database** | `src/db/` | Drizzle ORM schema (17 tables), migration SQL in `drizzle/`, and `client.ts` exporting shared `AppDb = PgDatabase<PgQueryResultHKT, typeof schema>` backed by either PGlite (`pglite-data/`) or Neon `drizzle-orm/neon-serverless` (`Pool` over WebSocket for ACID transactions). |
| **Domain Services** | `src/domain/` | **All** business rules and safety guardrails: `allergens`, `sanitizer`, `guards`, `eta`, `simulator`, `search`, `menu`, `cart`, `preview`, `order`, `preferences`, `errors`. Injectable `{ db, userId, profile, now }` for deterministic tests. |
| **MCP Server** | `src/mcp/`, `src/app/mcp/route.ts` | Thin stateless wrapper registering the 8 exact tools with Zod input/output schemas and `structuredContent`. Served at exact path `/mcp` with per-request `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })`. |
| **REST API** | `src/app/api/` | Thin handlers sharing `src/domain/*`, plus `/api/eval/token`, `/api/chat` (SSE), `/api/preferences/usual`, and `/api/orders/[id]/stream` (SSE). |
| **Genie Agent** | `src/agent/` | Explicit max-8-step loop connecting to our own `/mcp` as a real MCP client, with Gemini primary with optional alternate Gemini and Groq fallback (`temperature: 0`), a local deterministic mock, a clarification cap, and a code-level confirmation gate before `place_order`. |
| **Web UI** | `src/app/`, `src/components/` | Next.js App Router pages for auth, profile & token minting, streaming chat, collapsible tool traces, safety badges, live cart, usual-order shortcut, plain-text untrusted restaurant-info viewer, and live SSE order tracking. |

---

## Data Model (17 Postgres Tables)

- **Identity & Auth**: `users`, `profiles` (address, city, lat/lng, diet, normalized allergens, default_budget), `sessions` (SHA-256 token hash), `api_tokens` (SHA-256 bearer token hash, prefix, revoked_at, last_used_at).
- **Catalog**: `restaurants` (`city_normalized` index, coordinates, informational `open_hours`, authoritative `is_open`, `price_band`, `is_temporarily_closed`), `dishes` (`veg_type`, `prep_minutes`, `rating`, `allergens` **nullable** JSONB — `null` triggers fail-closed blocking for allergic users; `[]` means verified allergen-free). Real dataset (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents) is committed in `data/`.
- **Commerce**: `carts` (1 row per user → single restaurant enforced), `cart_items` (`user_id`, `dish_id` PK), `order_previews` (128-bit random `id`, `cart_hash`, `total_inr`, `requires_high_value_ack`, `expires_at`, `used_at`), `orders` (base state `PLACED`/`CANCELLED`, `placed_at`, `prep_time_min`, `eta_minutes`), `order_items`.
- **Order limit** (additive migration `0006`): `spend_limits` (one row per user: `max_total_inr`, timestamps).
- **Plans and groups** (additive migrations `0003`, `0004`, `0005`): `cart_constraints` (one row per cart owner: source `plan`|`group`, group id, portions, cap, every diner's rules, revision), `order_previews.constraint_digest` (nullable; the rules a preview was checked under), `groups` (owner, status, restaurant, planned portions, host-stated rules for unjoined spots, cap, revision, frozen/applied revision, order id, expiry), `group_members` (user, role, alias, meal-only extras, ready revision), `group_contributions` (member, dish, quantity, active/declined), `group_invites` (SHA-256 of the secret, expiry, revoked_at). `0005` adds nullable columns: the plan's cuisine / max spice / max arrival minutes on `cart_constraints` and `groups`, the approved snapshot (`groups.frozen_snapshot`: lines, unit prices, total, digest) and `group_members.ready_digest`.
- **Observability**: `eval_runs` is reserved in the schema. The current CLI writes JSON reports under `evals/results/`.
- **Evaluation layers**: live runs are captured once from the deployed `/api/chat` (`scripts/browser/live-chat-driver.js`) and scored offline twice from the same capture: strict v2 (`scripts/eval.ts --replay`) and catalog-aware v3 (`scripts/eval-behaviour.ts`, using `src/agent/eval-feasibility.ts` and `src/agent/eval-behaviour.ts`). Neither scorer is imported by the app; they cannot change runtime behaviour. [Method](docs/EVALUATION_METHODOLOGY.md)

---

## End-to-End Request Flow (Chat Message → Placed Order)

1. User sends a message in `/chat` → `POST /api/chat` (authenticated via `twiggy_session` cookie or Bearer token).
2. For cookie users, `/api/chat` mints a scoped internal `twg_...` Bearer token so Genie always executes through the real `/mcp` boundary.
3. `runAgentTurn` (`src/agent/loop.ts`) iterates up to 8 steps:
   - The live planner starts on Gemini 3.5 Flash-Lite by default. An explicitly configured alternate Gemini model and a configured Groq route are available on provider failure. Production skips cooling routes and bounds the entire planning window. Live evals use separate credentials, pace attempts per model, and enforce the run cap before dispatch. The mock remains locked out in production. [Capacity runbook](docs/GEMINI_CAPACITY.md)
   - Both planners use [cart edits](src/agent/cart-edit.ts) to read the current MCP cart for relative edits. The loop renders the MCP preview directly, remembers its ID and dispatches an affirmative response without asking the model to reconstruct that ID. A different request ends the approval exchange.
   - After a clarification is answered, the loop requires tool progress and suppresses repeat clarification. A fallback search leaves the cart untouched.
   - Before dispatching `place_order`, `evaluatePlaceOrderGate` verifies in code that (a) a preview was shown in a **prior** turn, (b) the latest user message is an explicit affirmative, and (c) above ₹2,000 a second explicit confirmation occurred.
   - Calls `/mcp` via `StreamableHTTPClientTransport` (`Authorization: Bearer <token>`).
4. `/mcp` applies per-IP rate limiting (300/min), authenticates the Bearer token to one `userId` + `profile`, creates a stateless per-request `McpServer`, and invokes `src/domain/*`.
5. On `preview_order`, the domain re-validates every item and persists a 128-bit `confirmation_id` bound to a SHA-256 `cart_hash` (`expires_at = now + 10 min`).
6. On `place_order`, `src/domain/order.ts` executes **one ACID transaction**:
   `UPDATE order_previews SET used_at = $now WHERE id = $id AND user_id = $userId AND used_at IS NULL AND expires_at > $now RETURNING id` → `INSERT INTO orders` → `INSERT INTO order_items` → `DELETE FROM carts`.
   If **any** step fails, Postgres rolls back everything so the `confirmation_id` is not consumed.
7. `/chat` opens an `EventSource` on `GET /api/orders/[id]/stream` to push simulated lifecycle updates (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) live into the chat feed.

---

## Guardrail Placement & Prompt-Injection Defense

1. **Domain Layer (enforced under both REST and MCP)**:
   - Diet matrix (`veg`, `jain`, `eggetarian`, `nonveg`) keyed on `veg_type` (`veg` → `veg` only; `jain` → `veg` AND `jain_friendly`; `eggetarian` → `veg` or `egg`; `nonveg` → all). Allergen check ALWAYS wins (e.g. eggetarian + `egg` allergy blocks egg dishes).
   - Canonical 7-allergen normalization & synonym resolution (`dairy`, `gluten`, `soy`, `peanut`, `tree_nut` **singular**, `egg`, `shellfish`). Input is first reduced to a lookup key (lowercase; `-`, `_`, `.`, `/` become spaces; punctuation stripped), then singular, joined (`pea nut`), descriptor-stripped (`dairy-free`, `milk products`) and conservative fuzzy forms are tried, so `tree-nuts`, `shell fish` and `glutten` all resolve. `"nuts"`/`"nut"` expands to BOTH `peanut` and `tree_nut`; `seafood` to `shellfish` + `fish` (fail-closed). Unknown strings are still enforced by exact match and are returned as `unrecognized_allergens` by `/api/eval/token` and `/api/profile`.
   - **User-stated spending caps**: `add_to_cart`, `preview_order` and `place_order` accept an optional `max_total_inr`. An edit that would exceed it throws `BUDGET_EXCEEDED` inside the cart transaction, so the cart is rolled back unchanged; preview issues no confirmation id; `place_order` checks it before the id is consumed. The profile `default_budget` stays an advisory warning (changing `place_order`'s required inputs could break legitimate external clients).
   - **Fail-closed missing allergens**: `allergens === null` blocks the dish whenever the user has any allergy.
   - **Withheld MCP descriptions**: `search_restaurants` and `get_menu` omit all free-text descriptions by default (`description_policy: "withheld_untrusted_text"`), returning only structured fields plus sanitized display names (`sanitizeDisplayName` never drops items, only removes injected suffixes). Regex sanitization is kept for plain-text web UI display only, clearly labelled `"Restaurant-provided info (untrusted)"`.
   - **Hard delivery-address invariant**: `placeOrder` re-fetches the authenticated user's persisted `profiles` row from Postgres so `delivery_address` can NEVER be overridden via tool input or injected restaurant text.
   - [Cart transactions](src/domain/cart.ts) lock the user's profile row before editing, previewing or placing an order. That row exists even before a cart does. A waiting request reads the committed profile and cart, so two checkouts cannot both consume the same cart. Writes for one user queue behind each other. An invalid swap rolls back in full.
   - Each search sample and menu item has its own ETA. The deadline filter applies to each dish before sampling.
   - **Open/closed & ETA**: `is_open` is the sole open/closed ordering gate (`open_hours` is informational only so tests pass at any IST hour). ETA uses `prep_minutes` (fastest matching compliant dish in search; slowest cart item in preview/order) + haversine travel from fixed centroids for all 6 contest cities.
   - Strict per-user scoping everywhere (`ORDER_NOT_FOUND` / `CONFIRMATION_NOT_FOUND` on cross-user access — zero existence leakage).
2. **Agent Layer**:
   - Code-level confirmation gate in `src/agent/policy.ts` blocks premature `place_order` even if an LLM tries to skip preview or user confirmation.
   - **Stored order limit (`0006`, `spend_limits`)**: a limit stated in chat is saved on the server by `/api/chat` (`applyStatedSpendLimit`) before Genie runs, so it survives refreshes, new tabs and a rejected edit, and binds every client: the web cart's +/− buttons, REST, Genie and MCP calls that never pass `max_total_inr`. `src/domain/spend-limit.ts` collects every hard limit (order limit, meal-plan cap, group cap, per-call `max_total_inr`) and the strictest one binds inside the same locked cart transaction; a change that does not raise the total is always allowed, so an over-limit cart can be reduced. Preview and `place_order` re-check the limits as they are now; changing or removing the limit retires outstanding previews; a successful order removes it. `GET /api/cart` adds a `budget` summary from the same rows, which the cart meter renders. The profile budget stays a guide.
   - `src/agent/spend-cap.ts` extracts stated limits (English + Hinglish); the chat route stores them and hands Genie the stored value (a value echoed back by the browser is ignored); `runAgentTurn` injects them as `max_total_inr` into every cap-aware call regardless of the model's arguments, keeps them across follow-ups, retires approval and asks one question on `BUDGET_EXCEEDED`, and clears them after an order.
   - `src/agent/plan-request.ts` turns a multi-person request into planner input with deterministic phrase rules (no model call): restrictions first (`extractAllergies`: trigger-first lists, keyword-last lists, `-free`), then a cuisine only from the remaining text, so "no seafood" is never a seafood request. Names outside the catalog's seven allergen labels are kept, enforced and asked about (`/api/chat` returns a question and the plan form, never a plan).
   - `place_order` is never auto-retried on transient transport errors.
3. **Abuse & Quota Layer**:
   - Per-IP fixed-window rate limiting on `POST /api/eval/token` (60/min) and `POST /mcp` (300/min), plus per-user rate limiting on `POST /api/chat` (20/min), returning HTTP `429` with `{ error_code, message, next_step }`.
   - Separate prod vs eval keys (`GEMINI_API_KEY` vs `GEMINI_API_KEY_EVAL`, `GROQ_API_KEY` vs `GROQ_API_KEY_EVAL`) and `--max-requests N` / `--intents A-B` budget guards in eval scripts.
   - `total_inr` equals the sum of item prices multiplied by their quantities.

---

## 23 Dec additions: continuity, evidence, planner, groups

**Cross-client continuity.** Every MCP client and the web app already share one server cart per
account. `/api/cart` now returns an ETag; `/chat` re-reads it with `If-None-Match` every 4.5 s while
the tab is visible, at once on focus/reconnect, with exponential backoff to 30 s, sequence numbers
that drop stale responses, and a pause during Genie's own turn. A change made elsewhere shows an
aria-live notice and retires any preview or approval shown in the page; the server independently
rejects the old confirmation by cart hash. An idle tab costs about seven 304s (0 body bytes) per 30 s.

**Why this? / What the assistant saw.** Built by the server when a preview is shown, from the
preview, a fresh `get_menu` checked against the profile and this turn's trace. No model call, never
sent to a model. The second panel runs `observationForModel`, the same function the prompt builder
uses, so it shows exactly what a live model is given. MCP omits flags derived from withheld
descriptions; the user's panel gets those flag labels (never the text) from a separate lookup.

**Planner ranking.** Pure function over the whole city catalog: one dish, or two different dishes
split evenly, one restaurant, every dish suits every diner. Lexicographic objective: named dishes →
no dessert-like items → two different base dishes → portion-weighted rating → ETA → total → ids. Not
"maximise spend", not claimed optimal. Because the cheapest single-dish plan is always in scope,
"won't fit" is a proof with the exact gap. 6–23 ms per city on the real catalog.

**Why shared drafts preserve one-user cart ownership.** A group is a separate draft. Guests write
requests to the draft, never to anyone's cart. Only the host imports an approved revision, into the
host's own `carts` row, in one transaction; orders keep `orders.user_id = host`. So existing
ownership checks (cart, preview, order, tracking, cancel) stay exactly as they were, and a grader
token is unaffected.

**Why server checks are repeated.** Clients are not trusted for prices, totals, diets, readiness or
revisions. Apply re-derives diners from current profiles and re-reads the catalog; `add_to_cart`
re-checks attached plan rules and refuses edits to an imported group cart; `preview_order` and
`place_order` re-read the group, every member's current restrictions and current prices, and compare
the stored constraint digest, so an approval cannot be recycled for a different plan with
identical lines.

**What happens on concurrent changes.** Cart writes lock the owner's profile row. Group writes lock
the group row and require the expected revision (`GROUP_CHANGED` + latest view otherwise). Host
import/abandon lock host profile → group row; nothing locks in the other order. Import is
idempotent; a failing line rolls back the whole import including the old-cart replacement; two
concurrent confirmations consume one single-use id and create one order.

**How the independent client differs from the web app.** An external MCP client (Claude, Cursor, a
grader) sees the same eight tools and the same server rules, including plan rules and the group
lock, but it owns the human conversation: the server can require a fresh preview and
`high_value_ack`, not prove a person said yes twice. Planning and groups are web actions; they are
not MCP tools and add no required MCP argument.

**Release switches.** `FEATURE_CART_SYNC`, `FEATURE_WHY_THIS`, `FEATURE_ASSISTANT_SAW`,
`FEATURE_PLANNER`, `FEATURE_GROUPS` (default on; `0`/`false`/`off` disables). They hide UI and
refuse creation routes only; attached plan/group rules, "Leave plan", group view, import of a frozen
draft, reopen and abandon keep working.

## 27 Dec additions: live-agent guards

Live Gemini traces on production showed three behaviours the system prompt already forbade:
- answering "something nice" with an unseen dish
- previewing Kung Pao Chicken for "egg fried rice" with an egg allergy
- repeating a zero-result `cuisine: "Jain"` search

Hindi and Hinglish reach every one of these checks through one normaliser (`src/agent/hindi.ts`); questions and small talk are recognised in `src/agent/conversation.ts` and cannot change the cart.

These are now enforced in code (`src/agent/request-guards.ts`):
- **One question first:** a deterministic one-question gate (no model call).
- **Menu-grounded adds:** only dish IDs a tool returned in the turn can be added.
- **Substitute consent:** a dish that does not match the user's named dish or cuisine words becomes an offer. The words are taken from a vocabulary generated read-only from the organizer catalog (`scripts/gen-food-vocabulary.mjs`). A "yes" adds that exact dish, which the server re-checks, and previews it; it never places an order.
- **No repeats:** identical read calls are not repeated.

Search also ignores a query or cuisine made only of diet or meal words and says so in `next_step`. **Why a mock scores higher than live:** the mock planner is deterministic code written against these tools, while the live model chooses its own calls. The gap between 34/40 (mock) and 30/40 (live on `cf657f2`) is exactly the four behaviours above.

## Trade-offs & Honest Limitations

- **`high_value_ack` trust boundary**: The server sees a boolean, not the conversation, so it cannot prove a human confirmed twice. It guarantees an order above ₹2,000 is never placed unless the caller explicitly asserts `high_value_ack: true` after encountering `requires_high_value_ack: true` in `preview_order` (and `HIGH_VALUE_ACK_REQUIRED` if omitted, with the same confirmation id still usable). Genie enforces the two separate human replies in code; the tool descriptions instruct external clients to ask twice and state the amount.
- **Optional spending cap**: `max_total_inr` is optional so existing clients keep working; a client that never passes it only gets the advisory profile-budget warning. A stronger future boundary would require an out-of-band human OTP / signed web approval click.
- **In-memory rate limiter**: Sufficient for single-instance demos; swap to Redis/KV for multi-region serverless deployments.
- **Polling, not push**: cart and group pages poll while visible. Cheap with 304s and survives serverless cold starts, but changes appear after up to ~4.5 s, not instantly.
- **Planner scope**: one or two dishes, even split; no per-diner menus, no split restaurants, no nutrition claims. Meal suitability is a documented name list because the catalog has no dish category.
- **Groups**: no payments or split bills; one host; guests see aliases only; reserved spots without host-stated rules are shown as unknown, never as allergy-free.
- **Stateless MCP vs streaming notifications**: Stateless Streamable HTTP (`sessionIdGenerator: undefined`) deploys cleanly on Vercel serverless functions without sticky sessions; live order tracking uses a dedicated SSE endpoint (`GET /api/orders/[id]/stream`).
- **Windows SWC fallback**: `scripts/next-run.mjs` isolates the `@next/swc-wasm-nodejs` workaround solely to Windows environments where Application Control blocks native `.node` binaries.

---

## Production deployment

The [live app](https://twiggy-genie-xi.vercel.app) runs on Vercel in Singapore (`sin1`) and uses Neon Postgres in Singapore (`aws-ap-southeast-1`). Each `POST /mcp` creates a stateless Streamable HTTP transport and authenticates its bearer token. The Neon WebSocket pool uses a short idle timeout, with no scheduled keep-alive requests.

- Runtime configuration includes `DATABASE_URL`, `APP_BASE_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GROQ_API_KEY`, and `GROQ_MODEL`.
- **Migrations are not applied at runtime on Neon in production.** Run the migration-only `npm run db:migrate` against Neon **before** deploying code that needs them ([runbook](docs/MIGRATION_RUNBOOK.md)); `/api/health` reports `schema` and `npm run release:check` fails if it lags.
- Optional runtime settings include `FEATURE_*` switches, `RATE_LIMIT_PLAN_PER_MIN`, `RATE_LIMIT_EVAL_TOKEN_PER_MIN`, `RATE_LIMIT_MCP_PER_MIN`, `RATE_LIMIT_CHAT_PER_MIN`, `DELIVERY_SPEED_KMH`, `HANDOFF_BUFFER_MIN`, `SIM_ACCEPTED_MIN`, and `SIM_PREPARING_MIN`.
- The local eval runner uses `GEMINI_API_KEY_EVAL` and/or `GROQ_API_KEY_EVAL`. The deployment workflow is in [DEPLOY_CHECKLIST.md](DEPLOY_CHECKLIST.md).

The health route reports restaurant and dish counts plus the deployment commit when available. Genie requires the exact total on high-value confirmation. The mock planner can offer a constrained substitute for an unavailable biryani or named restaurant. Accepting the offer generates a preview and starts a separate checkout approval.
