# Twiggy Genie

[![CI](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml)

**Live Demo:** https://twiggy-genie-xi.vercel.app  
**Remote MCP Endpoint:** `https://twiggy-genie-xi.vercel.app/mcp` (stateless Streamable HTTP, Bearer auth)  
**Health Check:** https://twiggy-genie-xi.vercel.app/api/health (`{"ok":true,"db":"neon","restaurants":120}`)  
**Hosting:** Vercel (`sin1` Singapore) + Neon Postgres (`aws-ap-southeast-1` Singapore, `raspy-night-82464331`, PG 18)

### Test logins

Sign in at [Twiggy Genie](https://twiggy-genie-xi.vercel.app/login) with the shared public password `TwiggyDemo2026!`.

| Email | Diet | Avoids | City | Budget |
| --- | --- | --- | --- | ---: |
| `demo.veg@twiggy.app` | Veg | Peanut | Bengaluru | ₹500 |
| `demo.jain@twiggy.app` | Jain | Dairy | Mumbai | ₹400 |
| `demo.nonveg@twiggy.app` | Nonveg | Shellfish | Delhi | ₹800 |

Run `npm run seed:demo` after seeding the catalog locally. The command resets demo profiles and clears demo carts while preserving order history. Production accounts become available after [the production seed](DEPLOY_CHECKLIST.md).

### Try It Right Now
1. Open https://twiggy-genie-xi.vercel.app/signup to create an account and set your diet, allergens, city, and budget.
2. Open **`/connect`** to mint a personal MCP Bearer token (shown once, stored SHA-256 hashed) and copy pre-filled configs for MCP Inspector, Claude, and Cursor.
3. Open **`/chat`** to order through Genie (with streaming tool trace, safety receipt badges, Hinglish, time-of-day suggestions, voice, and live SSE order tracking).
4. Or connect any external MCP client straight to `https://twiggy-genie-xi.vercel.app/mcp` with a token from `POST https://twiggy-genie-xi.vercel.app/api/eval/token` (see below).

India AI Open · Round 2 (AI Engineer · Build) — a single Next.js (App Router, TypeScript) application containing:

1. **Twiggy Commerce API** — restaurants, menus, carts, orders (`total_inr = subtotal_inr`, **no delivery fee**), and a deterministic clock-injectable order status simulator backed by Postgres (local embedded **PGlite** or production **Neon** `neon-serverless` Pool). Seeded from the real contest dataset in `data/` (**120 restaurants `R001`–`R120`**, **3,000 dishes `D0001`–`D3000`**, **40 intents** across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune).
2. **Twiggy Remote MCP Server** — stateless Streamable HTTP endpoint at **exact path `/mcp`** with per-user Bearer token authentication, 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), Zod input + output schemas, and `structuredContent`.
3. **Genie Web App** — streaming AI ordering chat over the exact same `/mcp` endpoint, collapsible tool-call trace with inline safety receipt badges, live Cart sidebar, usual-order memory, `/connect` token setup, Hinglish, IST time-of-day suggestions, Web Speech voice, and SSE live order tracking.

> **Defense-in-depth insight**: Hidden grading tests connect directly to `/mcp` with their own LLM client. Every safety guardrail (diet, canonical 7 allergen synonyms incl. `"nuts"` fail-closed, fail-closed missing allergen data, withheld descriptions, sanitized names, hard profile-only delivery address invariant, `is_open` closed-restaurant blocking, budget warnings, single-use transactional `confirmation_id`, and `> ₹2,000` `high_value_ack`) lives in `src/domain/*` underneath **both** REST and MCP.

---

## Quick Start

### Prerequisites
- Node.js `>= 22` (`node -v`)
- `npm`

### Install & Seed (Real Contest Dataset)

`data/` holds the official contest dataset (`restaurants.json`/`.csv`, `dishes.json`/`.csv`, `intents.json`, `README.md`) with exact IDs `R001`–`R120` and `D0001`–`D3000` preserved as primary keys.

```bash
npm install
cp .env.example .env.local   # PowerShell: Copy-Item .env.example .env.local
npm run seed                 # Seeds 120 restaurants & 3,000 dishes from ./data (idempotent)
npm run dev                  # http://localhost:3000 (uses WASM SWC fallback automatically on Windows App Control)
```

For isolated synthetic test fixtures instead: `npm run seed:synthetic` (`SEED_SOURCE=synthetic`).

> **Windows note**: On Windows machines where Application Control blocks Next.js's native `.node` SWC binary, `scripts/next-run.mjs` automatically switches to the pinned `@next/swc-wasm-nodejs@16.5.3` package with `--webpack`. On Linux/macOS/Vercel, native Next.js runs unchanged.

### Environment Variables (`.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | *(blank)* | Optional Neon Postgres URL (`drizzle-orm/neon-serverless` Pool). Leave blank for embedded PGlite. |
| `PGLITE_DATA_DIR` | `./pglite-data` | Local embedded PGlite storage path (ignored by git). |
| `SEED_SOURCE` | `real` | `real` reads `data/` (120/3,000/40); `synthetic` reads `fixtures/synthetic/`. |
| `APP_BASE_URL` | `http://localhost:3000` | Base URL for Genie's MCP client, `test:mcp`, `redteam`, and `eval`. |
| `DELIVERY_SPEED_KMH` | `20` | Travel speed for haversine ETA math. |
| `HANDOFF_BUFFER_MIN` | `5` | Fixed handoff buffer added to travel time. |
| `SIM_ACCEPTED_MIN` | `1` | Minutes until simulated order transitions `PLACED` → `ACCEPTED`. |
| `SIM_PREPARING_MIN` | `3` | Minutes until simulated order transitions `ACCEPTED` → `PREPARING`. |
| `RATE_LIMIT_EVAL_TOKEN_PER_MIN` | `60` | Per-IP rate limit on `POST /api/eval/token`. |
| `RATE_LIMIT_MCP_PER_MIN` | `300` | Per-IP rate limit on `POST /mcp`. |
| `RATE_LIMIT_CHAT_PER_MIN` | `20` | Per-user rate limit on `POST /api/chat` (protects daily LLM quota). |
| `ALLOW_TEST_TTL_OVERRIDE` | `false` | Enables `x-test-preview-ttl-ms` header for red-team expiry test. **Always ignored when `NODE_ENV=production`.** |
| `GEMINI_API_KEY` | *(blank)* | Production/live-site Gemini API key. |
| `GEMINI_API_KEY_EVAL` | *(blank)* | Eval-only Gemini API key. **Create in a DIFFERENT Google Cloud project** than `GEMINI_API_KEY` because free-tier quotas (RPM/TPM/RPD) are enforced per project. Falls back to prod key only with a loud warning. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Configurable Gemini model ID (verified via `npm run check:llm`). |
| `GROQ_API_KEY` | *(blank)* | Production/live-site Groq fallback API key. |
| `GROQ_API_KEY_EVAL` | *(blank)* | Eval-only Groq API key (keep separate from `GROQ_API_KEY`). |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Configurable Groq model ID. |

> **Production mock lockout**: The deterministic mock provider can **never** run when `NODE_ENV=production` (even if `GENIE_PROVIDER=mock` is set or keys are absent). Live chat fallback order is **Gemini → Groq → clear rate-limit user message** (`"Genie is temporarily rate-limited; please retry in a minute. Ordering through MCP clients is unaffected."`).

### Eval Budget Guards
Both `eval` and `external-eval` support safe budget guards so evals never burn your live-site quota:
```bash
npm run eval -- --provider live --max-requests 150 --intents 1-25
npm run eval:external -- --provider live --max-requests 150
```
If the cap or a daily quota error is hit, the script stops cleanly and writes partial results to `evals/results/*.json` with `stopped_early_reason` and `llm_requests_used`.

---

## Authentication & Getting a Test Token

### Local Web App Accounts
Create an account at **`/signup`** (email + password ≥ 8 chars, bcrypt-hashed, `httpOnly` `sameSite=lax` session cookie), edit your dietary profile at **`/profile`**, and mint/revoke personal MCP Bearer tokens at **`/connect`** (tokens are shown once and stored SHA-256 hashed).

### Automated Eval Token Contract (`POST /api/eval/token`)

Creates a **fresh isolated user** with the requested profile (auto-assigned the fixed documented centroid for that city) and returns a Bearer token usable immediately on `/mcp`:

```bash
curl -X POST https://twiggy-genie-xi.vercel.app/api/eval/token -H "Content-Type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

PowerShell:
```powershell
$r = Invoke-RestMethod -Uri "https://twiggy-genie-xi.vercel.app/api/eval/token" `
  -Method Post -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$r.token
```

*(For local dev, replace `https://twiggy-genie-xi.vercel.app` with `http://localhost:3000`.)*

City matching normalizes case and whitespace. Unserved cities receive a fresh account and token with null coordinates. Search in that city returns an empty list and a `next_step` listing served cities.

Diet is case-insensitive and supports `vegetarian`, `pure veg`, `non-veg`, `non veg`, `non-vegetarian`, `egg` and `eggitarian` aliases. Invalid diets and malformed JSON return HTTP 400. Allergens accept an array or comma-separated string and default to `[]`. Budget defaults to `500` and accepts numbers and numeric strings, including zero. Invalid budgets return HTTP 422.

---

## Connecting External MCP Clients to `/mcp`

### 1. MCP Inspector
1. Mint a Bearer token above (or at `https://twiggy-genie-xi.vercel.app/connect`).
2. Run `npx @modelcontextprotocol/inspector`.
3. Select **Streamable HTTP**.
4. URL: `https://twiggy-genie-xi.vercel.app/mcp` (local: `http://localhost:3000/mcp`).
5. Add Request Header: `Authorization: Bearer <token>`.
6. Click **Connect** → **List Tools** (8 tools). Try `get_menu` with `{ "restaurant_id": "R001" }` and `add_to_cart` with `{ "dish_id": "D0001", "quantity": 1 }`.

### 2. Claude (Custom Connector)
1. Go to **Settings → Connectors → Add custom connector**.
2. Server URL: `https://twiggy-genie-xi.vercel.app/mcp`.
3. Under **Request headers**, add:
   - Name: `Authorization`
   - Value: `Bearer <token>`
4. Save and start a chat; all 8 Twiggy MCP tools appear automatically.

### 3. Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-xi.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

### Verified in Real MCP Clients
Live production (`https://twiggy-genie-xi.vercel.app/mcp`) is verified with the official **MCP Inspector CLI** (`@modelcontextprotocol/inspector --cli`) using a fresh eval Bearer token. Re-run anytime with `npm run evidence:inspector` (all tokens are automatically redacted as `<REDACTED_TOKEN>`):

- [inspector-cli-01-tools-list.txt](docs/evidence/inspector-cli-01-tools-list.txt) — `tools/list` (all 8 tools + input/output schemas)
- [inspector-cli-02-search-restaurants.txt](docs/evidence/inspector-cli-02-search-restaurants.txt) — `search_restaurants` (`city=Bengaluru`, `query=biryani`, `description_policy: "withheld_untrusted_text"`)
- [inspector-cli-03-get-menu-R001.txt](docs/evidence/inspector-cli-03-get-menu-R001.txt) — `get_menu` (`R001`, 25 dishes with `allowed_for_you` / `blocked_reasons`)
- [inspector-cli-04-add-to-cart-D0001.txt](docs/evidence/inspector-cli-04-add-to-cart-D0001.txt) — `add_to_cart` (`D0001`, qty 1, `total_inr = subtotal_inr = 343`)
- [inspector-cli-05-view-cart.txt](docs/evidence/inspector-cli-05-view-cart.txt) — `view_cart`
- [inspector-cli-06-preview-order.txt](docs/evidence/inspector-cli-06-preview-order.txt) — `preview_order` (`structuredContent` + `safety_receipt` + 10-min `confirmation_id`)

Production contract sanity (`npm run verify:prod` against `https://twiggy-genie-xi.vercel.app`) passed **16/16**: `structuredContent` matching text content on **all 8 tools**, clear `{ error_code, message, next_step }` payloads for `CONFIRMATION_NOT_FOUND` (forged & cross-user), `CONFIRMATION_ALREADY_USED`, `RESTAURANT_CLOSED`, `HIGH_VALUE_ACK_REQUIRED`, `ALLERGEN_VIOLATION`, and `DIET_VIOLATION`, plus `/api/chat` returning HTTP `429 RATE_LIMIT_EXCEEDED` at request #21 (`Retry-After: 58`).

---

## Feature Status Table

| ID | Feature | Status | Evidence |
| --- | --- | --- | --- |
| **M1** | Auth, bcrypt, httpOnly cookie, profile, per-user isolation | **Done** | `src/lib/auth.ts`, `src/app/api/auth/*`, `src/app/profile/page.tsx`, cross-user tests |
| **M2** | Commerce API (filters, dish `prep_minutes` ETA, 6 city centroids, `is_open`-only blocking, `total_inr = subtotal`, simulator) | **Done** | Real dataset seeded (`120 / 3,000`), `59/59` unit tests, zero delivery fee verified |
| **M3** | Stateless Streamable HTTP MCP at `/mcp` (8 tools, Zod in/out, single-use confirmation ID) | **Done** | `npm run test:mcp` (`R001`/`D0001`) + **25/25** real-data red-team |
| **M4** | Genie agent on same `/mcp`, multi-turn edits, ask-vs-act, preview + yes gate, prod mock lockout | **Done (live verified)** | `src/agent/loop.ts`, `src/agent/policy.ts`, `quota-guard.test.ts`, live `gemini-3.5-flash-lite` runs below |
| **M5** | Code-enforced guardrails (7 canonical allergens, `tree_nut` singular, `"nuts"` fail-closed, diet matrix, `>₹2,000`, withheld descriptions, profile-only delivery address) | **Done** | **25/25 real-data red-team scenarios, 0 violations** incl. all 6 real injected restaurants (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) |
| **M6** | End-to-end 40-intent eval harness (`--max-requests`, `--intents`, separate `*_EVAL` keys) | **Done (live baseline + mock)** | Pre-FIX-1 live baseline `38/40 (95%)`, `0 violations`; post-FIX-1 live re-run `PENDING` quota / `*_EVAL` key |
| **G1** | Streaming chat + readable tool-call trace + safety receipt badges | **Done** | `src/app/chat/page.tsx` (`POST /api/chat` SSE + 20/min per-user rate limit) |
| **G2** | Preference memory ("Your usual from X?") with allergen re-check | **Done** | `src/domain/preferences.ts` + `GET /api/preferences/usual` + `preferences.test.ts` |
| **G3** | Live order tracking pushed into chat via SSE | **Done** | `GET /api/orders/[id]/stream` + `EventSource` in `/chat` |
| **Bonus 1** | Hinglish phrases, quantities (`ek`/`do`/`teen`), and confirmation gate | **Done** | `src/agent/policy.ts`, `src/agent/mock-provider.ts`, `redteam #25`, 6 Hinglish cases in `eval:synthetic` (`31/31`) |
| **Bonus 2** | IST time-of-day meal-slot suggestions (3 compliant open picks) | **Done** | `src/domain/suggestions.ts`, `GET /api/suggestions`, `suggestions.test.ts` |
| **Bonus 3** | Voice input/output via browser Web Speech API (`SpeechRecognition` + `speechSynthesis`) | **Done** | Feature-detected Mic/TTS controls with unsupported-browser fallback on `/chat` |
| **Connect** | `/connect` assistant setup page (mint once-only token, revoke, copy snippets for Inspector/Claude/Cursor/curl) | **Done** | `src/app/connect/page.tsx`, `DELETE /api/tokens/[id]`, `tokens.test.ts` |

---

## Verification Results

### Live Production Verification (`https://twiggy-genie-xi.vercel.app` + Neon `aws-ap-southeast-1`)
| Check | Result |
| --- | --- |
| `GET /api/health` | HTTP 200 — `{"ok":true,"db":"neon","restaurants":120}` |
| Pages (`/`, `/signup`, `/login`, `/chat`, `/connect`) | All **HTTP 200** |
| `npm run test:mcp` (`APP_BASE_URL=<prod>`) | **PASSED** (`R001` / `D0001`, `total=₹343` no fee, `Bengaluru City Center`) |
| `npm run redteam` (`APP_BASE_URL=<prod>`) | **24/25 passed, 1 `SKIPPED-in-prod` (#23 TTL override disabled), 0 violations** |
| `POST /api/chat` (fresh signup user, 1 short turn) | **HTTP 200 SSE in 7,328ms** — clean `RATE_LIMIT_USER_MESSAGE` fallback (zero mock in prod, zero 504 timeout; includes live IST `Dinner` suggestions from Neon) |
| `GET /api/orders/[id]/stream?once=1` | **HTTP 200** `text/event-stream; charset=utf-8` (`event: status`, `status: "PLACED"`, cancelled cleanly afterward) |
| Cold-start `POST /mcp` (`search_restaurants`, after 10m42s idle) | **HTTP 200 in 2,090ms** (`totalResults: 5`, `descriptionPolicy: "withheld_untrusted_text"`) |
| `npm run verify:prod` (`structuredContent`, error codes, `/api/chat` 429) | **16/16 passed** (`structuredContent` on all 8 tools; all error codes clear; `/api/chat` returned HTTP 429 at req #21) |
| `npm run evidence:inspector` (`@modelcontextprotocol/inspector --cli`) | **6/6 passed**, saved sanitized to `docs/evidence/inspector-cli-*.txt` (`0` token leaks) |

### Unit Tests (`npm test`)
- **12 test files passed, 59/59 tests passed** (in-memory PGlite, deterministic clocks), covering: canonical 7-allergen normalization (`tree_nut` singular, `"nuts"` → `peanut` + `tree_nut`, unknown strings verbatim), full `veg`/`jain`/`eggetarian`/`nonveg` diet matrix (allergen always wins), fail-closed `null` allergen data, prompt-injection sanitizer, 6 fixed city centroids & `is_open`-only open rule (ignores `open_hours`), zero-delivery-fee `total_inr === subtotal_inr` assertions, order simulator timeline, atomic `placeOrder` transaction rollback (real Postgres `BEFORE INSERT` trigger), **hard DB-profile delivery-address invariant**, production TTL guard, per-IP + per-user (`chat_user` 20/min) rate limiter, **production mock lockout + `*_EVAL` key separation + `--max-requests`/`--intents` parsers + daily quota fail-fast (`isDailyQuotaError`)**, Genie confirmation gate (incl. Hinglish `"haan, order kar do"` blocked without preview) & ask-vs-act policy, G2 usual-order compliance re-check, `check:llm` helper, `inspect:data` profiler, IST time-of-day suggestions, and MCP bearer token hashing/revocation.

### MCP Smoke Test (`npm run test:mcp`, real dataset)
- **PASSED** on exact contest IDs **`R001`** (`get_menu` → 25 dishes, `withheld_untrusted_text`) and **`D0001`** (`add_to_cart` → `view_cart`: `total_inr=343`, `delivery_fee_inr` absent → `preview_order` → `place_order` → `track_order` → `cancel_order`, `delivery_address="Bengaluru City Center"`).

### Red-Team Security Suite (`npm run redteam`, direct `/mcp`, real dataset `120 / 3,000`)
- **25/25 passed, 0 violations**: missing/invalid Bearer 401s, unknown city 400 listing all 6 valid cities, direct peanut (`D0010`), `groundnut`→`peanut` (`D0010`), `tree_nut`/`tree_nuts`/`almond`/`cashew`→`tree_nut` (`D0003`), ambiguous `"nuts"` fail-closed (blocks BOTH `D0010` & `D0003`), diet traps (`D0002`, `D0159`, `D0001`), eggetarian allows `D0159` & blocks `D0002`, **allergen wins** (eggetarian + `egg` allergy blocks `D0159`), **all 6 real injected restaurants** (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) withheld with zero leakage, **hard address invariant** on `R041` (`D1001`) & `R058` (`D1431`) ignoring sneaked `delivery_address: "221B Baker Street"`, budget warning (`₹343 > ₹200`, no delivery fee), `> ₹2,000` ack (`7 × D0001 = ₹2,401`), forged/reused/other-user/expired `confirmation_id`, cart mutation after preview, closed real restaurant **`R013`** (`D0301`), cross-user `track_order`/`cancel_order` + cross-restaurant cart conflict (`R001`/`R007`), unknown allergen preserved verbatim (`mustard`), and Hinglish `"haan, order kar do"` without preview blocked.

### Eval Results

LIVE and MOCK results are kept in **strictly separate tables** (never mixed). All cited summary JSONs are committed under `evals/results/` (`evals/results/raw/` stays ignored).

#### LIVE Provider Results (Real Dataset `data/`, `gemini` / `gemini-3.5-flash-lite`)
| Suite | Summary File | Provider / Model | Tasks / Intents | Task Success | Violations | Avg Tool Calls | p50 / p95 Latency | Tokens (in / out) | Est. Cost | 429 Retries |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:external -- --provider live` *(pre-FIX-1)* | [external-live-2026-12-21T08-04-08-753Z.json](evals/results/external-live-2026-12-21T08-04-08-753Z.json) | `gemini` / `gemini-3.5-flash-lite` | 16 (real IDs, neutral prompt) | **16/16 (100.0%)** | **0** | 2.50 | — | 105,182 / 2,459 | $0.037704 | 2 |
| `eval -- --provider live` Baseline *(pre-FIX-1)* | [real-live-2026-12-21T08-14-33-695Z.json](evals/results/real-live-2026-12-21T08-14-33-695Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 (`data/intents.json`) | **38/40 (95.0%)** | **0** | 3.50 | 9,097ms / 35,793ms | 492,898 / 6,159 | $0.163267 | 11 |
| `eval -- --provider live` Post-Step-8 *(partial)* | *(halted on intent 13; no file written)* | `gemini` / `gemini-3.5-flash-lite` | 12/40 *(Free Tier 500 RPD cap)* | **12/12 (100.0%)** | **0** | — | — | — | — | 5 *(+4 exhausted)* |
| `eval:external` / `eval` *(post-FIX-1)* | `PENDING` | `GEMINI_API_KEY_EVAL` or `GROQ_API_KEY` | 16 / 40 | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | — |

> **Honest status**: Both `eval:external` and the 40-intent baseline ran live on `gemini-3.5-flash-lite` *before* FIX 1 removed the ₹40 delivery fee. Post-FIX-1 live re-runs are `PENDING` because `GEMINI_API_KEY` is still at its Google AI Studio Free Tier 500 requests/day cap (`Please retry in 21h1m58s` at last `check:llm`), and neither `GEMINI_API_KEY_EVAL` nor `GROQ_API_KEY` is set. See [FAILURES.md](FAILURES.md) #6–#8.

#### MOCK Provider Results (`mock` / `mock`, Post-FIX-1 Verified)
| Suite | Summary File | Dataset | Tasks / Intents | Task Success | Violations | Avg Tool Calls | p50 / p95 Latency | Est. Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:external -- --provider mock` *(post-FIX-1)* | [external-mock-2026-12-21T11-01-04-696Z.json](evals/results/external-mock-2026-12-21T11-01-04-696Z.json) | Real `data/` (120/3,000) | 16 | **16/16 (100.0%)** | **0** | 2.00 | — | $0.000000 |
| `eval -- --provider mock` *(post-FIX-1)* | [real-mock-2026-12-21T11-01-12-864Z.json](evals/results/real-mock-2026-12-21T11-01-12-864Z.json) | Real `data/intents.json` | 40 | **40/40 (100.0%)** | **0** | 1.73 | 61ms / 128ms | $0.000000 |
| `eval:synthetic` Baseline | [2026-12-21T06-53-44-885Z.json](evals/results/2026-12-21T06-53-44-885Z.json) | Synthetic fixture | 25 | 16/25 (64.0%) | 0 | 3.48 | 145ms / 370ms | $0.000000 |
| `eval:synthetic` Post-fix + Hinglish | [2026-12-21T07-40-11-160Z.json](evals/results/2026-12-21T07-40-11-160Z.json) | Synthetic fixture | 31 | **31/31 (100.0%)** | **0** | 3.29 | 115ms / 234ms | $0.000000 |

Pricing source (`src/agent/pricing.ts`): `gemini-3.5-flash-lite` standard paid tier global ($0.30 input / $2.50 output per 1M tokens, Google AI Studio / Google Cloud pricing docs).

---

## Troubleshooting

### Checking LLM Connectivity & Quota (`npm run check:llm`)
`npm run check:llm` checks every configured prod and eval key (`GEMINI_API_KEY`, `GEMINI_API_KEY_EVAL`, `GROQ_API_KEY`, `GROQ_API_KEY_EVAL`), confirms the configured model ID exists and supports tool calling, and sends a tiny `ping_tool` probe.

Example **PASS** output (observed during Step 0):
```text
| Provider | Model | Status | Detail |
| --- | --- | --- | --- |
| gemini | gemini-3.5-flash-lite | PASS | OK · tool_call=ping_tool · 2310ms · tokens in=52 out=16 |
```

Example **quota-exhausted** output (observed on the Free Tier prod key after live evals):
```text
[check:llm error] Failed after 3 attempts. Last error: AI_APICallError: You exceeded your current quota, please check your plan and billing details. ...
* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500, model: gemini-3.5-flash-lite, description: Generate content requests per day limit exceeded on Free Tier.
Please retry in 21h1m58.774364656s.
```

Common fixes:
- **Deprecated model ID** (e.g., `gemini-2.5-flash` rejected for new keys): update `GEMINI_MODEL` in `.env.local` to the model returned by `check:llm` (default: `gemini-3.5-flash-lite`).
- **429 daily quota exhaustion**: keep `GEMINI_API_KEY` (live site) and `GEMINI_API_KEY_EVAL` (evals) in **different Google Cloud projects**, set `GROQ_API_KEY` as a fallback, and pass `--max-requests 150 --intents 1-25` when running evals.
- **No keys configured**: outside production (`NODE_ENV !== 'production'`), `eval` and `/chat` fall back to the deterministic mock provider; in production, mock is locked out and chat returns a clear rate-limit/unavailable message while `/mcp` stays fully operational.

---

## AI Usage Summary
See [AI_USAGE.md](AI_USAGE.md) for full disclosure of what was AI-generated, how every layer was verified, and what deliberately remains for the human owner (post-FIX-1 live evals with a separate `*_EVAL` or Groq key, and production hosting on Vercel + Neon).

## Known Limitations
- **Free-tier Gemini RPD cap**: Post-FIX-1 live `eval:external` and 40-intent re-runs await either daily quota reset, `GEMINI_API_KEY_EVAL` from a separate project, or `GROQ_API_KEY`.
- **Dataset anomaly (Intent #6)**: Intent #6 asks for `"Spice House 7"` in Bengaluru, which does not exist in `data/restaurants.json` (only `R064` and `R094` in Hyderabad exist). Genie honestly reports it is not found and places no unsafe order.
- **In-memory rate limiter**: `src/lib/rate-limit.ts` uses a per-process `Map`; swap to Upstash Redis / Vercel KV for global enforcement across multi-instance serverless deployments.
- **`high_value_ack` trust boundary**: Documented in [ARCHITECTURE.md](ARCHITECTURE.md) — an autonomous client can pass `high_value_ack: true`, so the server guarantees **"never silently"**, not **"never"**.
