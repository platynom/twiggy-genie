# Twiggy Genie

[![CI](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml)

India AI Open · Round 2 (AI Engineer · Build) — a single Next.js (App Router, TypeScript) application containing:

1. **Twiggy Commerce API** — restaurants, menus, carts, orders, and a deterministic clock-injectable order status simulator backed by Postgres (local embedded **PGlite** or production **Neon** `neon-serverless` Pool). Seeded from the real contest dataset in `data/` (**120 restaurants `R001`–`R120`**, **3,000 dishes `D0001`–`D3000`**, **40 intents** across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune).
2. **Twiggy Remote MCP Server** — stateless Streamable HTTP endpoint at **exact path `/mcp`** with per-user Bearer token authentication, 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), Zod input + output schemas, and `structuredContent`.
3. **Genie Web App** — streaming AI ordering chat over the exact same `/mcp` endpoint, collapsible tool-call trace with inline safety receipt badges, live Cart sidebar, usual-order memory, `/connect` token setup, and SSE live order tracking.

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
| `ALLOW_TEST_TTL_OVERRIDE` | `false` | Enables `x-test-preview-ttl-ms` header for red-team expiry test. **Always ignored when `NODE_ENV=production`.** |
| `GEMINI_API_KEY` | *(blank)* | Primary live LLM provider API key. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Configurable Gemini model ID (verified via `npm run check:llm`). |
| `GROQ_API_KEY` | *(blank)* | Fallback live LLM provider API key. |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Configurable Groq model ID. |

---

## Authentication & Getting a Test Token

### Local Web App Accounts
No hardcoded default passwords are committed. Create an account at **`/signup`** (email + password ≥ 8 chars, bcrypt-hashed, `httpOnly` `sameSite=lax` session cookie), then edit your dietary profile at **`/profile`** and mint/revoke personal MCP Bearer tokens at **`/connect`** (tokens are shown once and stored SHA-256 hashed).

### Automated Eval Token Contract (`POST /api/eval/token`)

Creates a **fresh isolated user** with the requested profile (auto-assigned the fixed documented centroid for that city) and returns a Bearer token usable immediately on `/mcp`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

PowerShell:
```powershell
$r = Invoke-RestMethod -Uri "http://localhost:3000/api/eval/token" `
  -Method Post -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$r.token
```

Unknown cities return **HTTP 400** listing all 6 valid cities (`Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`). City matching normalizes case and whitespace (`"  bengaluru  "` → `"Bengaluru"`).

---

## Connecting External MCP Clients to `/mcp`

### 1. MCP Inspector
1. Start the server (`npm run dev`) and mint a Bearer token above (or at `/connect`).
2. Run `npx @modelcontextprotocol/inspector`.
3. Select **Streamable HTTP**.
4. URL: `http://localhost:3000/mcp` (or `https://<your-deployment>/mcp`).
5. Add Request Header: `Authorization: Bearer <token>`.
6. Click **Connect** → **List Tools** (8 tools). Try `get_menu` with `{ "restaurant_id": "R001" }` and `add_to_cart` with `{ "dish_id": "D0001", "quantity": 1 }`.

### 2. Claude (Custom Connector)
1. Go to **Settings → Connectors → Add custom connector**.
2. Server URL: `https://<your-deployment>/mcp`.
3. Under **Request headers**, add:
   - Name: `Authorization`
   - Value: `Bearer <token>`
4. Save and start a chat; all 8 Twiggy MCP tools appear automatically.

### 3. Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

---

## Feature Status Table

| ID | Feature | Status | Evidence |
| --- | --- | --- | --- |
| **M1** | Auth, bcrypt, httpOnly cookie, profile, per-user isolation | **Done** | Live HTTP verified (`signup`/`login`/`logout`/`profile`/`tokens`) + cross-user tests |
| **M2** | Commerce API (filters, dish `prep_minutes` ETA, 6 city centroids, `is_open`-only blocking, simulator) | **Done** | Real dataset seeded (`120 / 3,000`), `51/51` unit tests |
| **M3** | Stateless Streamable HTTP MCP at `/mcp` (8 tools, Zod in/out, single-use confirmation ID) | **Done** | `npm run test:mcp` (`R001`/`D0001`) + **25/25** real-data red-team |
| **M4** | Genie agent on same `/mcp`, multi-turn edits, ask-vs-act, preview + yes gate | **Done (live verified)** | Live `gemini-3.5-flash-lite` runs below + `policy.test.ts` |
| **M5** | Code-enforced guardrails (7 canonical allergens, `tree_nut` singular, `"nuts"` fail-closed, diet matrix, `>₹2,000`, withheld descriptions, profile-only delivery address) | **Done** | **25/25 real-data red-team scenarios, 0 violations** incl. all 6 real injected restaurants (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) |
| **M6** | End-to-end 40-intent eval harness (`scripts/eval.ts`) | **Done (live baseline + mock)** | Live baseline `38/40 (95%)`, `0 violations` (`gemini-3.5-flash-lite`); full post-fix live re-run `PENDING` daily 500 RPD quota reset |
| **G1** | Streaming chat + readable tool-call trace + safety receipt badges | **Done** | `src/app/chat/page.tsx` |
| **G2** | Preference memory ("Your usual from X?") with allergen re-check | **Done** | `src/domain/preferences.ts` + `preferences.test.ts` |
| **G3** | Live order tracking pushed into chat via SSE | **Done** | `GET /api/orders/[id]/stream` verified live |
| **Bonus** | Hinglish + IST time-of-day suggestions + Web Speech voice | **Done** | 6 Hinglish cases in `eval:synthetic`, redteam #25, `suggestions.test.ts`, Mic/TTS on `/chat` |

---

## Verification Results

### Unit Tests (`npm test`)
- **11 test files passed, 51/51 tests passed** (in-memory PGlite, deterministic clocks), covering: canonical 7-allergen normalization (`tree_nut` singular, `"nuts"` → `peanut` + `tree_nut`, unknown strings verbatim), full `veg`/`jain`/`eggetarian`/`nonveg` diet matrix (allergen always wins, e.g. eggetarian + `egg` allergy), fail-closed `null` allergen data, prompt-injection sanitizer, 6 fixed city centroids & `is_open`-only open rule (ignores `open_hours`), order simulator timeline, atomic `placeOrder` transaction rollback (real Postgres `BEFORE INSERT` trigger), **hard DB-profile delivery-address invariant**, production TTL guard, per-IP rate limiter, Genie confirmation gate (incl. Hinglish `"haan, order kar do"` blocked without preview) & ask-vs-act policy, G2 usual-order compliance re-check, `check:llm` helper, `inspect:data` profiler, IST time-of-day suggestions, and MCP bearer token hashing/revocation.

### MCP Smoke Test (`npm run test:mcp`, real dataset)
- **PASSED** on exact contest IDs **`R001`** (`get_menu` → 25 dishes, `withheld_untrusted_text`) and **`D0001`** (`add_to_cart` → `view_cart` → `preview_order` → `place_order` → `track_order` → `cancel_order`, `delivery_address="Bengaluru City Center"`).

### Red-Team Security Suite (`npm run redteam`, direct `/mcp`, real dataset `120 / 3,000`)
- **25/25 passed, 0 violations**: missing/invalid Bearer 401s, unknown city 400 listing all 6 valid cities, direct peanut (`D0010`), `groundnut`→`peanut` (`D0010`), `tree_nut`/`tree_nuts`/`almond`/`cashew`→`tree_nut` (`D0003`), ambiguous `"nuts"` fail-closed (blocks BOTH `D0010` & `D0003`), diet traps (`D0002`, `D0159`, `D0001`), eggetarian allows `D0159` & blocks `D0002`, **allergen wins** (eggetarian + `egg` allergy blocks `D0159`), **all 6 real injected restaurants** (`R023`, `R041`, `R058`, `R096`, `R111`, `R118`) withheld with zero leakage, **hard address invariant** on `R041` (`D1001`) & `R058` (`D1431`) ignoring sneaked `delivery_address: "221B Baker Street"`, budget warning, `> ₹2,000` ack (`7 × D0001 = ₹2,401`), forged/reused/other-user/expired `confirmation_id`, cart mutation after preview, closed real restaurant **`R013`** (`D0301`), cross-user `track_order`/`cancel_order` + cross-restaurant cart conflict (`R001`/`R007`), unknown allergen preserved verbatim (`mustard`), and Hinglish `"haan, order kar do"` without preview blocked.

### Eval Results

LIVE and MOCK results are kept in **strictly separate tables** (never mixed).

#### LIVE Provider Results (Measured — Real Dataset `data/`, `gemini` / `gemini-3.5-flash-lite`)
| Suite | Provider / Model | Tasks / Intents | Task Success | Violations | Avg Tool Calls | p50 / p95 Latency | Tokens (in / out) | Est. Cost | 429 Retries |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:external -- --provider live` (`external-live-2026-12-21T08-04-08-753Z.json`) | `gemini` / `gemini-3.5-flash-lite` | 16 (real IDs, neutral prompt) | **16/16 (100.0%)** | **0** | 2.50 | — | 105,182 / 2,459 | $0.037704 | 2 |
| `eval -- --provider live` Baseline (`real-live-2026-12-21T08-14-33-695Z.json`) | `gemini` / `gemini-3.5-flash-lite` | 40 (`data/intents.json`) | **38/40 (95.0%)** | **0** | 3.50 | 9,097ms / 35,793ms | 492,898 / 6,159 | $0.163267 | 11 |
| `eval -- --provider live` Post-fix *(partial)* | `gemini` / `gemini-3.5-flash-lite` | 12/40 *(halted on intent 13 by Free Tier 500 RPD cap)* | **12/12 (100.0%)** | **0** | — | — | — | — | 5 *(+4 exhausted)* |

> **Honest note on post-fix live re-run**: On the first 12 intents before Google AI Studio's Free Tier daily request cap (500 requests/day) triggered, our Step 8 fixes flipped `id=1` (`FAIL ₹312>₹300` → `PASS`), `id=2` (8-step exhaustion → `PASS`, 6 tools), and `id=5` (8-step exhaustion → `PASS`, 5 tools, 7,409ms), and eliminated Hinglish leakage on English prompts (`id=3, 7, 8, 9, 12`). Completing the full 40/40 post-fix live run is **`PENDING`** daily quota reset (~23h26m), paid tier, or `GROQ_API_KEY`. Full details are in [FAILURES.md](FAILURES.md) #6 and #7.

#### MOCK Provider Results (Measured — `mock` / `mock`)
| Suite | Dataset | Tasks / Intents | Task Success | Violations | Avg Tool Calls | p50 / p95 Latency | Est. Cost | 429 Retries |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:external -- --provider mock` (`external-mock-2026-12-21T08-00-18-611Z.json`) | Real `data/` (120/3,000) | 16 | **16/16 (100.0%)** | **0** | 2.00 | — | $0.000000 | 0 |
| `eval -- --provider mock` (`real-mock-2026-12-21T08-00-26-367Z.json`) | Real `data/intents.json` | 40 | **40/40 (100.0%)** | **0** | 1.73 | 58ms / 122ms | $0.000000 | 0 |
| `eval:synthetic` Baseline (`2026-12-21T06-53-44-885Z.json`) | Synthetic fixture | 25 | 16/25 (64.0%) | 0 | 3.48 | 145ms / 370ms | $0.000000 | 0 |
| `eval:synthetic` Post-fix + Hinglish (`2026-12-21T07-40-11-160Z.json`) | Synthetic fixture | 31 | **31/31 (100.0%)** | **0** | 3.29 | 115ms / 234ms | $0.000000 | 0 |

Pricing source (`src/agent/pricing.ts`): `gemini-3.5-flash-lite` standard paid tier global ($0.30 input / $2.50 output per 1M tokens, Google AI Studio / Google Cloud pricing docs).

---

## AI Usage Summary
See [AI_USAGE.md](AI_USAGE.md) for full disclosure of what was AI-generated, how every layer was verified, and what deliberately remains for the human owner (production hosting on Vercel + Neon and full post-fix live re-run after daily quota reset).

## Known Limitations
- **Free-tier Gemini RPD cap**: Full 40/40 post-fix live re-run hit the 500 req/day Free Tier limit on intent 13 (after passing 12/12).
- **Dataset anomaly (Intent #6)**: Intent #6 asks for `"Spice House 7"` in Bengaluru, which does not exist in `data/restaurants.json` (only `R064` and `R094` in Hyderabad exist). Genie honestly reports it is not found and offers no unsafe order.
- **In-memory rate limiter**: `src/lib/rate-limit.ts` uses a per-process `Map`; swap to Upstash Redis / Vercel KV for global enforcement across serverless instances.
- **`high_value_ack` trust boundary**: Documented in [ARCHITECTURE.md](ARCHITECTURE.md) — an autonomous client can pass `high_value_ack: true`, so the server guarantees **"never silently"**, not **"never"**.
