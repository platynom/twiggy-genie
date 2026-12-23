# Architecture (`ARCHITECTURE.md`)

## System Overview

```mermaid
flowchart TD
    UI["Web UI (/chat, /profile, /login, /signup)"] --> ChatAPI["POST /api/chat (SSE)"]
    UI --> RestAPI["Commerce REST API (/api/*)"]
    External["External Grader / Claude / Cursor / Inspector"] --> MCP["POST /mcp (Stateless Streamable HTTP)"]
    EvalAPI["POST /api/eval/token"] --> Auth["Auth & Rate Limiter (src/lib/*)"]
    ChatAPI --> Agent["Genie Agent Loop (src/agent/loop.ts)"]
    Agent --> Policy["Code-Level Confirmation Gate (src/agent/policy.ts)"]
    Agent --> MCPClient["MCP Client (StreamableHTTPClientTransport)"]
    MCPClient --> MCP
    MCP --> Auth
    RestAPI --> Auth
    Auth --> Domain["Domain Service Layer (src/domain/*)"]
    Domain --> Guards["Diet / Allergen / Fail-Closed / Sanitizer"]
    Domain --> Sim["Clock-Injectable ETA & Order Simulator"]
    Domain --> DB["Postgres (PGlite local / Neon serverless Pool prod)"]
```

## Layers & Single Source of Truth

| Layer | Path | Responsibility |
| --- | --- | --- |
| **Data Adapter** | `src/data/` | Maps raw dataset JSON/CSV files into canonical types (`CanonicalRestaurant`, `CanonicalDish`, `CanonicalIntent`). Swapping in the real contest files edits **one file** (`adapter.ts`). |
| **Database** | `src/db/` | Drizzle ORM schema (12 tables), migration SQL in `drizzle/`, and `client.ts` exporting shared `AppDb = PgDatabase<PgQueryResultHKT, typeof schema>` backed by either PGlite (`pglite-data/`) or Neon `drizzle-orm/neon-serverless` (`Pool` over WebSocket for ACID transactions). |
| **Domain Services** | `src/domain/` | **All** business rules and safety guardrails: `allergens`, `sanitizer`, `guards`, `eta`, `simulator`, `search`, `menu`, `cart`, `preview`, `order`, `preferences`, `errors`. Injectable `{ db, userId, profile, now }` for deterministic tests. |
| **MCP Server** | `src/mcp/`, `src/app/mcp/route.ts` | Thin stateless wrapper registering the 8 exact tools with Zod input/output schemas and `structuredContent`. Served at exact path `/mcp` with per-request `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })`. |
| **REST API** | `src/app/api/` | Thin handlers sharing `src/domain/*`, plus `/api/eval/token`, `/api/chat` (SSE), `/api/preferences/usual`, and `/api/orders/[id]/stream` (SSE). |
| **Genie Agent** | `src/agent/` | Explicit max-8-step loop connecting to our own `/mcp` as a real MCP client, with Gemini primary with optional alternate Gemini and Groq fallback (`temperature: 0`), a local deterministic mock, a clarification cap, and a code-level confirmation gate before `place_order`. |
| **Web UI** | `src/app/`, `src/components/` | Next.js App Router pages for auth, profile & token minting, streaming chat, collapsible tool traces, safety badges, live cart, usual-order shortcut, plain-text untrusted restaurant-info viewer, and live SSE order tracking. |

---

## Data Model (12 Postgres Tables)

- **Identity & Auth**: `users`, `profiles` (address, city, lat/lng, diet, normalized allergens, default_budget), `sessions` (SHA-256 token hash), `api_tokens` (SHA-256 bearer token hash, prefix, revoked_at, last_used_at).
- **Catalog**: `restaurants` (`city_normalized` index, coordinates, informational `open_hours`, authoritative `is_open`, `price_band`, `is_temporarily_closed`), `dishes` (`veg_type`, `prep_minutes`, `rating`, `allergens` **nullable** JSONB — `null` triggers fail-closed blocking for allergic users; `[]` means verified allergen-free). Real dataset (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents) is committed in `data/`.
- **Commerce**: `carts` (1 row per user → single restaurant enforced), `cart_items` (`user_id`, `dish_id` PK), `order_previews` (128-bit random `id`, `cart_hash`, `total_inr`, `requires_high_value_ack`, `expires_at`, `used_at`), `orders` (base state `PLACED`/`CANCELLED`, `placed_at`, `prep_time_min`, `eta_minutes`), `order_items`.
- **Observability**: `eval_runs` is reserved in the schema. The current CLI writes JSON reports under `evals/results/`.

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
   - `src/agent/spend-cap.ts` extracts stated limits (English + Hinglish) into session state; `runAgentTurn` injects them as `max_total_inr` into every cap-aware call regardless of the model's arguments, keeps them across follow-ups, retires approval and asks one question on `BUDGET_EXCEEDED`, and clears them after an order.
   - `place_order` is never auto-retried on transient transport errors.
3. **Abuse & Quota Layer**:
   - Per-IP fixed-window rate limiting on `POST /api/eval/token` (60/min) and `POST /mcp` (300/min), plus per-user rate limiting on `POST /api/chat` (20/min), returning HTTP `429` with `{ error_code, message, next_step }`.
   - Separate prod vs eval keys (`GEMINI_API_KEY` vs `GEMINI_API_KEY_EVAL`, `GROQ_API_KEY` vs `GROQ_API_KEY_EVAL`) and `--max-requests N` / `--intents A-B` budget guards in eval scripts.
   - `total_inr` equals the sum of item prices multiplied by their quantities.

---

## Trade-offs & Honest Limitations

- **`high_value_ack` trust boundary**: The server sees a boolean, not the conversation, so it cannot prove a human confirmed twice. It guarantees an order above ₹2,000 is never placed unless the caller explicitly asserts `high_value_ack: true` after encountering `requires_high_value_ack: true` in `preview_order` (and `HIGH_VALUE_ACK_REQUIRED` if omitted, with the same confirmation id still usable). Genie enforces the two separate human replies in code; the tool descriptions instruct external clients to ask twice and state the amount.
- **Optional spending cap**: `max_total_inr` is optional so existing clients keep working; a client that never passes it only gets the advisory profile-budget warning. A stronger future boundary would require an out-of-band human OTP / signed web approval click.
- **In-memory rate limiter**: Sufficient for single-instance demos; swap to Redis/KV for multi-region serverless deployments.
- **Stateless MCP vs streaming notifications**: Stateless Streamable HTTP (`sessionIdGenerator: undefined`) deploys cleanly on Vercel serverless functions without sticky sessions; live order tracking uses a dedicated SSE endpoint (`GET /api/orders/[id]/stream`).
- **Windows SWC fallback**: `scripts/next-run.mjs` isolates the `@next/swc-wasm-nodejs` workaround solely to Windows environments where Application Control blocks native `.node` binaries.

---

## Production deployment

The [live app](https://twiggy-genie-xi.vercel.app) runs on Vercel in Singapore (`sin1`) and uses Neon Postgres in Singapore (`aws-ap-southeast-1`). Each `POST /mcp` creates a stateless Streamable HTTP transport and authenticates its bearer token. The Neon WebSocket pool uses a short idle timeout, with no scheduled keep-alive requests.

- Runtime configuration includes `DATABASE_URL`, `APP_BASE_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GROQ_API_KEY`, and `GROQ_MODEL`.
- Optional runtime settings include `RATE_LIMIT_EVAL_TOKEN_PER_MIN`, `RATE_LIMIT_MCP_PER_MIN`, `RATE_LIMIT_CHAT_PER_MIN`, `DELIVERY_SPEED_KMH`, `HANDOFF_BUFFER_MIN`, `SIM_ACCEPTED_MIN`, and `SIM_PREPARING_MIN`.
- The local eval runner uses `GEMINI_API_KEY_EVAL` and/or `GROQ_API_KEY_EVAL`. The deployment workflow is in [DEPLOY_CHECKLIST.md](DEPLOY_CHECKLIST.md).

The health route reports restaurant and dish counts plus the deployment commit when available. Genie requires the exact total on high-value confirmation. The mock planner can offer a constrained substitute for an unavailable biryani or named restaurant. Accepting the offer generates a preview and starts a separate checkout approval.
