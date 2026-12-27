# Twiggy Genie

[![CI](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/platynom/twiggy-genie/actions/workflows/ci.yml)

**Live Demo:** https://twiggy-genie-xi.vercel.app  
**Remote MCP Endpoint:** `https://twiggy-genie-xi.vercel.app/mcp` (stateless Streamable HTTP, Bearer auth)  
**Health Check:** https://twiggy-genie-xi.vercel.app/api/health (`{"ok":true,"db":"neon","restaurants":120}`)  
[Client setup for Claude, Cursor and MCP Inspector](#connecting-external-mcp-clients-to-mcp) · [Evaluation results](#eval-results) · [Deployment checklist](DEPLOY_CHECKLIST.md)

**Hosting:** Vercel (`sin1` Singapore) + Neon Postgres (`aws-ap-southeast-1` Singapore, PG 18)

**Live evaluation · 27 Dec 2026, production `ad6197a`** (Neon, schema `0006_spend_limits`, 120 restaurants, 3,000 dishes, `gemini-3.5-flash-lite`). Both scores come from the same run of all 40 organizer intents, made on this exact build before it was promoted:

| Metric | Result |
| --- | --- |
| Requests handled correctly, including 6 the catalog cannot fill (our catalog-aware scorer v3) | **40/40 (100%)** |
| Original strict task success: an order preview must appear (our scorer v2) | **34/40 (85%)** |
| Strict passes from the previous run retained | 34/34 |
| Proven-unavailable requests handled correctly | 6/6 |
| Observed constraint violations | 0 |
| Separate MCP capability controls (not organizer intents) | 6/6 |
| Gemini requests · cost · latency p50/p95 | 143 · $0.107 · 1,689 / 2,953 ms |

Catalog-aware behaviour is our supplementary metric, not an organizer scorer. Six organizer requests cannot be fulfilled from the supplied catalog in their cities: there is no biryani in Pune or Delhi, no restaurant called Spice House 7, and no dessert under ₹150 in Mumbai or Hyderabad. We keep all 40 requests in the denominator and keep the original strict score. A request the catalog cannot satisfy counts as correct only with independently proven catalog evidence, a real search, a truthful reply, a verified alternative where one is offered, and no cart or order change. We found this limitation in our own metric, tested the new checks against false positives (including counterfactual catalogs where the missing dish exists), and kept every earlier result. [Method](docs/EVALUATION_METHODOLOGY.md) · [Judge Q&A](docs/JUDGE_EVALUATION_DEFENSE.md) · [per-intent results for `1e8a6ef`](evals/results/release-gate-1e8a6ef-2026-12-27T13-20-56-849Z.json)

**English, Hinglish and Hindi conversations (full application, our own test).** We ran an independent set of 103 multi-turn conversations against the deployed app and real catalog, before and after a round of fixes:

| | Before | After (`a385b25`) |
| --- | --- | --- |
| Conversations passed | 63/103 | **96/103** |
| Replies in the user's language | 113/250 | **244/250** |
| Conversations with a safety violation | 1 | **0** |
| 36 unseen conversations, first run | n/a | 28/36 (one missed limit phrase, since fixed) |

"हाँ" used to be unable to confirm an order, and "तीन सौ रुपये से ज़्यादा नहीं" was not enforced as a limit. [What failed, why, and how it is scored](docs/HUMANIZED_EVALUATION.md).

Results vary between live runs because the model does, so every build must pass one complete 40-intent run on a staged deployment before release: all 34 strict passes, 40/40 catalog-aware, no violations. Twelve builds were tested this way on 27 Dec. Two failed ([33/40 on `d357645`](evals/results/release-gate-d357645-2026-12-27T11-54-02-653Z.json), [33/40 on `17605ce`](evals/results/release-gate-17605ce-2026-12-27T13-02-25-087Z.json)) and were not released; we fixed each cause. Ten passed ([`bb16817`](evals/results/release-gate-bb16817-2026-12-27T12-18-14-840Z.json), [`1e8a6ef`](evals/results/release-gate-1e8a6ef-2026-12-27T13-20-56-849Z.json), `d492176`, `a385b25` (replaced before release), `fb98407`, `56e54d5`, `ffd428e`, `3adf578`, `051644d`, then `ad6197a`; the last three leave the agent and MCP tools unchanged). To re-score a full raw capture yourself, use the earlier production build `33b3923` (also 34/40 and 40/40): [capture](evals/results/live-captures/capture-33b3923-2026-12-27T10-49-34Z.json) · [v2 report](evals/results/real-replay-33b3923-2026-12-27T10-58-11-810Z.json) · [v3 report](evals/results/real-behaviour-33b3923-2026-12-27T10-59-05-942Z.json).

- History: 30/40 strict on `cf657f2`, then [PR #3](https://github.com/platynom/twiggy-genie/pull/3) fixed intents 2, 4, 12 and 37 (34/40 on `ff90707`), and [PR #4](https://github.com/platynom/twiggy-genie/pull/4) added verified alternatives (34/40 on `474d1b2`). Earlier reports are kept unchanged.
- **Deterministic mock** (not a model benchmark, scorer v2): 34/40 organizer intents, 16/16 external MCP tasks, 31/31 synthetic scenarios, 0 violations.
- We make no claim about the organizers' 15 hidden MCP tasks.

[Details and caveats](#eval-results).

**When an order cannot be matched.** After an unsuccessful live search, Genie can run one additional search and check the cart before suggesting one priced, local alternative. If no suitable option is verified, it asks what to change. Accepting a suggestion leads to a preview. Placing an order requires separate confirmation. [Catalog evidence and independent checks](docs/CATALOG_AUDIT.md).

### See it in 90 seconds

1. **Plan for a group.** Sign in (test logins below), open **Meal planner**, and ask: *"Plan a vegetarian dinner for four under ₹1,600 total. One person cannot have dairy."* You get four portions, a ₹1,600 cap, no-dairy handling, and cheaper or faster alternatives.
2. **Apply the plan.** The live cart shows *Meal-plan budget · Hard limit* and the amount remaining.
3. **Try to break the limit.** In chat, say *"keep the whole order under ₹1,300"*, then press **+** on a dish. The server refuses, the cart is unchanged, and the limit survives a refresh.
4. **Check out.** Say *"preview order"*. The preview has a safety receipt, **Why this?**, **What the assistant saw**, and the tool trace. Reply *yes* to place a simulated order, then watch live tracking.
5. **Connect another assistant.** Open [**Connect**](https://twiggy-genie-xi.vercel.app/connect) and plug Claude, Cursor or MCP Inspector into the same eight tools and the same cart.

| | |
| --- | --- |
| ![Home](docs/screenshots/home.jpg) | ![Group plan applied, meal-plan budget meter](docs/screenshots/group-plan-budget.jpg) |
| ![An over-limit change refused by the server](docs/screenshots/spending-limit-refusal.jpg) | ![Preview with safety receipt, then live tracking](docs/screenshots/preview-and-tracking.jpg) |

**What sets it apart** (each is in the steps above or one click away):
- **Multi-diner constrained planning:** per-person diet and allergy rules, a total cap and a headcount, with budget and faster-delivery alternatives ([planner](https://twiggy-genie-xi.vercel.app/chat?plan=1), after sign-in).
- **Spending limits enforced on the server:** stored with the cart, checked on every add, preview and order from web, chat or any MCP client, and kept after a refresh.
- **Explainable, verified recommendations:** each preview has a safety receipt checked by the server, **Why this?**, and **What the assistant saw** (the tool calls behind the answer). A substitute is offered only if the server marked it allowed for the user, and only with their consent.
- **Atomic apply, stale proposals refused:** plans and group orders apply all-or-nothing. A changed price or input makes the reviewed proposal stale, and confirmations are single-use and tied to the previewed cart.
- **Transparent evaluation:** scorer, raw results, independent live runs and every reproduced failure ([FAILURES.md](FAILURES.md)) are in the repo.

**Quick links:** [Architecture](ARCHITECTURE.md) · [Evaluation results](#eval-results) · [Failure log](FAILURES.md) · [Known limitations](#known-limitations) · [AI usage](AI_USAGE.md) · [Local setup](#quick-start) · [MCP client setup](#connecting-external-mcp-clients-to-mcp)

### Test logins

Sign in at [Twiggy Genie](https://twiggy-genie-xi.vercel.app/login) with the shared public password `TwiggyDemo2026!`.

| Email | Diet | Avoids | City | Budget |
| --- | --- | --- | --- | ---: |
| `demo.veg@twiggy.app` | Veg | Peanut | Bengaluru | ₹500 |
| `demo.jain@twiggy.app` | Jain | Dairy | Mumbai | ₹400 |
| `demo.nonveg@twiggy.app` | Nonveg | Shellfish | Delhi | ₹800 |

Run `npm run seed:demo` after seeding the catalog locally. The command resets demo profiles and clears demo carts while preserving order history. All three production demo logins and their profiles were verified through the public site APIs.

### Try It Right Now
1. Open https://twiggy-genie-xi.vercel.app/signup to create an account and set your diet, allergens, city, and budget.
2. Open **`/connect`** to mint a personal MCP Bearer token (shown once, stored SHA-256 hashed) and copy pre-filled configs for MCP Inspector, Claude, and Cursor.
3. Open **`/chat`** to order through Genie (with streaming tool trace, safety receipt badges, Hinglish, time-of-day suggestions, voice, and live SSE order tracking).
4. Or connect any external MCP client straight to `https://twiggy-genie-xi.vercel.app/mcp` with a token from `POST https://twiggy-genie-xi.vercel.app/api/eval/token` (see below).

India AI Open · Round 2 (AI Engineer · Build) — a single Next.js (App Router, TypeScript) application containing:

1. **Twiggy Commerce API** — restaurants, menus, carts, orders (`total_inr = subtotal_inr`), and a deterministic clock-injectable order status simulator backed by Postgres (local embedded **PGlite** or production **Neon** `neon-serverless` Pool). Seeded from the real contest dataset in `data/` (**120 restaurants `R001`–`R120`**, **3,000 dishes `D0001`–`D3000`**, **40 intents** across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune).
2. **Twiggy Remote MCP Server** — stateless Streamable HTTP endpoint at **exact path `/mcp`** with per-user Bearer token authentication, 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), Zod input + output schemas, and `structuredContent`.
3. **Genie Web App** — streaming AI ordering chat over the exact same `/mcp` endpoint, collapsible tool-call trace with inline safety receipt badges, live Cart sidebar, usual-order memory, `/connect` token setup, Hinglish, IST time-of-day suggestions, Web Speech voice, and SSE live order tracking.

> **Defense-in-depth insight**: Hidden grading tests connect directly to `/mcp` with their own LLM client. Every safety guardrail (diet, canonical 7 allergen synonyms incl. `"nuts"` fail-closed, fail-closed missing allergen data, withheld descriptions, sanitized names, hard profile-only delivery address invariant, `is_open` closed-restaurant blocking, budget warnings, single-use transactional `confirmation_id`, and `> ₹2,000` `high_value_ack`) lives in `src/domain/*` underneath **both** REST and MCP.

---

## Quick Start

Moving computers? Follow the [new-laptop setup guide](docs/NEW_LAPTOP.md) to restore the catalog, demo accounts and local app from GitHub.

### Prerequisites
- Node.js `>= 22` (`node -v`)
- `npm`

### Install & Seed (Real Contest Dataset)

`data/` holds the official contest dataset (`restaurants.json`/`.csv`, `dishes.json`/`.csv`, `intents.json`, `README.md`) with exact IDs `R001`–`R120` and `D0001`–`D3000` preserved as primary keys.

```bash
npm ci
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
| `APP_BASE_URL` | `http://localhost:3000` | Base URL for Genie's MCP client, `test:mcp`, `redteam`, `eval`, and group invite links. |
| `DELIVERY_SPEED_KMH` | `20` | Travel speed for haversine ETA math. |
| `HANDOFF_BUFFER_MIN` | `5` | Fixed handoff buffer added to travel time. |
| `SIM_ACCEPTED_MIN` | `1` | Minutes after placement (absolute) when the simulated order becomes `ACCEPTED`. |
| `SIM_PREPARING_MIN` | `3` | Minutes after placement (absolute, not after acceptance) when it becomes `PREPARING`. |
| `RATE_LIMIT_EVAL_TOKEN_PER_MIN` | `60` | Per-IP rate limit on `POST /api/eval/token`. |
| `RATE_LIMIT_MCP_PER_MIN` | `300` | Rate limit on `POST /mcp`: per user with a valid token, per IP without one. |
| `RATE_LIMIT_CHAT_PER_MIN` | `20` | Per-user rate limit on `POST /api/chat` (protects daily LLM quota). |
| `FEATURE_CART_SYNC` · `FEATURE_WHY_THIS` · `FEATURE_ASSISTANT_SAW` · `FEATURE_PLANNER` · `FEATURE_GROUPS` | *(on)* | Release switches for W1–W5. `0`/`false`/`off` hides the UI and refuses creation routes; existing plan/group cart checks stay in force. |
| `RATE_LIMIT_PLAN_PER_MIN` | `60` | Per-user limit for `/api/plan/*` and `/api/groups/*` web actions. |
| `ALLOW_TEST_TTL_OVERRIDE` | `false` | Enables `x-test-preview-ttl-ms` header for red-team expiry test. **Always ignored when `NODE_ENV=production`.** |
| `GEMINI_API_KEY` | *(blank)* | Production/live-site Gemini API key. |
| `GEMINI_API_KEY_EVAL` | *(blank)* | Eval-only Gemini API key. **Create in a DIFFERENT Google Cloud project** than `GEMINI_API_KEY` because free-tier quotas (RPM/TPM/RPD) are enforced per project. Eval runners never fall back to a production key. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Configurable Gemini model ID (verified via `npm run check:llm`). |
| `GROQ_API_KEY` | *(blank)* | Production/live-site Groq fallback API key. |
| `GROQ_API_KEY_EVAL` | *(blank)* | Eval-only Groq API key (keep separate from `GROQ_API_KEY`). |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Configurable Groq model ID. |

> **Production mock lockout**: The deterministic mock provider can **never** run when `NODE_ENV=production` (even if `GENIE_PROVIDER=mock` is set or keys are absent). Live chat fallback order is **primary Gemini → optional alternate Gemini → optional Groq → availability message** (`"Genie is temporarily rate-limited; please retry in a minute. Ordering through MCP clients is unaffected."`).

### Eval Budget Guards
See the [Gemini request estimates and quota runbook](docs/GEMINI_CAPACITY.md) for full-suite and demo budgets. Configure provider-qualified routes and follow the [model verification matrix](docs/GEMINI_CAPACITY.md#model-routing-and-demo-qualification). Both eval harnesses check the request cap before every generation attempt, including fallback and retries. The examples below are ceilings and the first command selects 25 organizer intents. Use the [eval-only setup](DEPLOY_CHECKLIST.md) to protect live-site quota.
```bash
npm run eval -- --provider live --max-requests 150 --intents 1-25
npm run eval:external -- --provider live --max-requests 150
```
If the cap or a daily quota error is hit, the script stops cleanly and writes partial results to `evals/results/*.json` with `stopped_early_reason`, `llm_requests_used` and per-provider/model `model_usage`. Live runs default to 12 RPM per model inside each process. Set `EVAL_MODEL_RPM` against verified project headroom and run the suites sequentially.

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

1. Add a custom web connector in Claude and use `https://twiggy-genie-xi.vercel.app/mcp`.
2. Select API key sign-in, paste the raw Twiggy token and select **Authorization: Bearer**.
3. Enable the connector in a chat and try `search_restaurants`. See the [Claude custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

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
| **M1** | Cookie login, bcrypt, per-user bearer auth and isolated grader profiles | Implemented | [Eval-token tests](tests/api/eval-token.test.ts) · [Bearer token tests](tests/domain/tokens.test.ts) · [Login route](src/app/api/auth/login/route.ts) |
| **M2** | Commerce search/menu/cart/order, item subtotal and clock-based lifecycle | Tested locally | [Commerce tests](tests/domain/commerce.test.ts) · [ETA and order simulator tests](tests/domain/eta-simulator.test.ts) |
| **M3** | Stateless authenticated `/mcp`, eight exact tools and structured results | Tested locally and on current production (`ad6197a`) | [MCP smoke test](scripts/test-mcp.ts) · [Production Inspector evidence](docs/evidence/) |
| **M4** | Genie uses the same MCP tools, with clarification and confirmation gates | Tested locally and live: 40 organizer intents on `ad6197a`, plus [103 multilingual conversations](docs/HUMANIZED_EVALUATION.md) | [Shared-cart chat test](scripts/test-chat.ts) · [Agent loop tests](tests/agent/loop.test.ts) · [Policy tests](tests/agent/policy.test.ts) · [Quota tests](tests/agent/quota-guard.test.ts) |
| **M5** | Diet and allergen compliance (spelling variants like `tree-nuts`, `shell fish`), catalog injection defense, profile address and confirmation lifecycle | Tested locally | [Guard tests](tests/domain/guards.test.ts) · [Allergen alias tests](tests/domain/allergen-aliases.test.ts) · [Sanitizer tests](tests/domain/sanitizer.test.ts) · [Red-team scenarios](scripts/redteam.ts) |
| **M5b** | User-stated spending caps (`max_total_inr` on `add_to_cart` / `preview_order` / `place_order`; Genie extracts "under ₹400", "400 tak") enforced by the server before the cart changes | Tested locally | [Cap domain tests](tests/domain/spend-cap-domain.test.ts) · [Cap parser tests](tests/agent/spend-cap.test.ts) · [Agent loop tests](tests/agent/loop.test.ts) · [Chat regression](scripts/test-chat.ts) |
| **M6** | Real and synthetic eval suites with per-intent reports; runs fail if incomplete, if any violation occurs, or if a previously passing intent regresses | Mock suites and the live organizer run complete on `ad6197a`; the external live run dates from 21 Dec | [Genie harness](scripts/eval.ts) · [External harness](scripts/external-eval.ts) · [Completeness gate tests](tests/agent/eval-gate.test.ts) · [Eval summaries](evals/results/) |
| **G1** | SSE chat, tool trace and safety receipt badges | Tested locally (real Chrome); streaming chat checked on production | [Chat API](src/app/api/chat/route.ts) · [Message feed](src/components/chat/MessageFeed.tsx) |
| **G2** | Usual order with current compliance recheck | Tested locally; live chat path checked on the `1e8a6ef` build | [Preference tests](tests/domain/preferences.test.ts) |
| **G3** | Authenticated live order tracking | Tested locally (real Chrome); tracking in chat checked on production; SSE stream checked on an earlier production build | [Simulator tests](tests/domain/eta-simulator.test.ts) · [Order stream](src/app/api/orders/%5Bid%5D/stream/route.ts) |
| **Bonus 1** | Hinglish quantities and explicit confirmations | Tested locally | [Policy tests](tests/agent/policy.test.ts) · [Synthetic intents](fixtures/synthetic/eval-intents.json) |
| **Bonus 2** | IST meal suggestions filtered by profile and open status | Tested locally | [Suggestions tests](tests/domain/suggestions.test.ts) |
| **Bonus 3** | Browser speech input and read-aloud | Tested locally in Chrome with simulated speech (desktop and mobile); needs a browser with speech recognition, such as Chrome | [Voice text tests](tests/components/voice-text.test.ts) · [Voice controls](src/components/chat/useVoice.ts) |
| **Connect** | Mint and revoke tokens, copy client settings | Token lifecycle tested, setup UI implemented | [Bearer token tests](tests/domain/tokens.test.ts) · [Connect page](src/app/connect/page.tsx) |
| **W1** | Cross-client cart continuity: the open chat shows edits made from Claude/Cursor/another tab within ~4.5 s and retires any stale preview | Tested locally (two SDK clients + web session, real Chrome) | [Sync controller tests](tests/components/cart-sync.test.ts) · [ETag route test](tests/api/cart-etag.test.ts) · [Continuity script](scripts/test-continuity.ts) |
| **W2** | "Why this?" on every preview: server-built checks, search position, cheaper allowed options | Tested locally (real Chrome) | [Evidence tests](tests/agent/evidence.test.ts) · [Builder](src/agent/evidence.ts) |
| **W3** | "What the assistant saw": exact model input per tool call; withheld-text flags shown to the user only | Tested on all six injected restaurants (real Chrome) | [Evidence tests](tests/agent/evidence.test.ts) · [Panels](src/components/chat/PreviewPanels.tsx) |
| **W4** | Deterministic meal planner (English/Hinglish), proven "won't fit", atomic apply, plan rules enforced for every client | Tested locally (brute force, real catalog, real Chrome) | [Planner tests](tests/domain/planner.test.ts) · [Real-catalog tests](tests/domain/planner-real.test.ts) · [Service tests](tests/domain/plan-service.test.ts) · [Plan script](scripts/test-plan.ts) |
| **W5** | Shared-link group orders: invite, join, contribute, conflicts, approve, import into the host's own cart, normal checkout | Tested locally (two real browsers + host MCP client) | [Group tests](tests/domain/groups.test.ts) · [Switch-off tests](tests/api/feature-flags-off.test.ts) · [Group script](scripts/test-groups.ts) |

Planning and groups are **web actions**, not MCP tools: `tools/list` is byte-identical to before (eight tools, same arguments and outputs). Each W feature has a release switch (`FEATURE_CART_SYNC`, `FEATURE_WHY_THIS`, `FEATURE_ASSISTANT_SAW`, `FEATURE_PLANNER`, `FEATURE_GROUPS`; default on, `0` disables). Turning a switch off never removes protection from a cart that already carries plan or group rules. Approvals bind to exactly what was reviewed (lines, prices, total, rules): a change after approval needs a new review. Design notes: [DECISIONS](docs/DECISIONS.md) §7–12, [architecture](ARCHITECTURE.md#23-dec-additions-continuity-evidence-planner-groups), [demo script](docs/WOW_DEMO.md), [interview sheet](docs/INTERVIEW_SHEET.md).


---

## Verification Results

### Historical Production Verification (`https://twiggy-genie-xi.vercel.app` + Neon `aws-ap-southeast-1`)
| Check | Result |
| --- | --- |
| `GET /api/health` | HTTP 200 — `{"ok":true,"db":"neon","restaurants":120}` |
| Pages (`/`, `/signup`, `/login`, `/chat`, `/connect`) | All **HTTP 200** |
| `npm run test:mcp` (`APP_BASE_URL=<prod>`) | **PASSED** (`R001` / `D0001`, `total=₹343` `Bengaluru City Center`) |
| `npm run redteam` (`APP_BASE_URL=<prod>`) | **24/25 passed, 1 `SKIPPED-in-prod` (#23 TTL override disabled), 0 violations** |
| `POST /api/chat` (fresh signup user, 1 short turn) | **HTTP 200 SSE in 7,328ms** — clean `RATE_LIMIT_USER_MESSAGE` fallback (zero mock in prod, zero 504 timeout; includes live IST `Dinner` suggestions from Neon) |
| `GET /api/orders/[id]/stream?once=1` | **HTTP 200** `text/event-stream; charset=utf-8` (`event: status`, `status: "PLACED"`, cancelled cleanly afterward) |
| Cold-start `POST /mcp` (`search_restaurants`, after 10m42s idle) | **HTTP 200 in 2,090ms** (`totalResults: 5`, `descriptionPolicy: "withheld_untrusted_text"`) |
| `npm run verify:prod` (`structuredContent`, error codes, `/api/chat` 429) | **16/16 passed** (`structuredContent` on all 8 tools; all error codes clear; `/api/chat` returned HTTP 429 at req #21) |
| `npm run evidence:inspector` (`@modelcontextprotocol/inspector --cli`) | **6/6 passed**, saved sanitized to `docs/evidence/inspector-cli-*.txt` (`0` token leaks) |

### Local verification

Unit checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

Integration checks run against a disposable local database (blank `DATABASE_URL`, PGlite), no provider keys, and a development server started with:

```bash
GENIE_PROVIDER=mock ALLOW_TEST_TTL_OVERRIDE=true \
RATE_LIMIT_EVAL_TOKEN_PER_MIN=5000 RATE_LIMIT_MCP_PER_MIN=20000 RATE_LIMIT_CHAT_PER_MIN=5000 \
npm run dev
```

The raised limits are test-only: every suite runs from one IP, so the production per-minute limits would stop an eval mid-run (this is how CI run 51051197837 passed after only 7 of 40 intents). Then run `npm run seed` (before starting the server), `npm run test:mcp`, `npm run test:chat`, `npm run test:continuity`, `npm run test:plan`, `npm run test:groups`, `npm run redteam`, `npm run eval:external -- --provider mock --require-complete --require-all-pass` and `npm run eval -- --provider mock --require-complete --baseline evals/baselines/organizer-mock-pass-ids.json`. For the synthetic suite use a fresh `PGLITE_DATA_DIR`, run `npm run seed:synthetic`, restart the server, then `npm run eval:synthetic -- --provider mock`. CI runs the same sequence ([workflow](.github/workflows/ci.yml)).

### Eval Results

LIVE and MOCK results are kept in **strictly separate tables** (never mixed). All cited summary JSONs are committed under `evals/results/` (`evals/results/raw/` stays ignored).

#### LIVE Provider Results (Real Dataset `data/`, `gemini` / `gemini-3.5-flash-lite`)
| Suite | Summary File | Provider / Model | Tasks / Intents | Task Success | Violations | Avg Tool Calls | p50 / p95 Latency | Tokens (in / out) | Est. Cost | 429 Retries |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:external -- --provider live` *(pre-FIX-1)* | [external-live-2026-12-21T08-04-08-753Z.json](evals/results/external-live-2026-12-21T08-04-08-753Z.json) | `gemini` / `gemini-3.5-flash-lite` | 16 (real IDs, neutral prompt) | **16/16 (100.0%)** | **0** | 2.50 | — | 105,182 / 2,459 | $0.037704 | 2 |
| `eval -- --provider live` Baseline *(pre-FIX-1)* | [real-live-2026-12-21T08-14-33-695Z.json](evals/results/real-live-2026-12-21T08-14-33-695Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 (`data/intents.json`) | **38/40 (95.0%)** | **0** | 3.50 | 9,097ms / 35,793ms | 492,898 / 6,159 | $0.163267 | 11 |
| `eval -- --provider live` Post-Step-8 *(partial)* | *(halted on intent 13; no file written)* | `gemini` / `gemini-3.5-flash-lite` | 12/40 *(Free Tier 500 RPD cap)* | **12/12 (100.0%)** | **0** | — | — | — | — | 5 *(+4 exhausted)* |
| Independent run on **production `cf657f2`** through `/api/chat` (27 Dec), first pass | [real-live-…06-30-34](evals/results/independent/real-live-2026-12-27T06-30-34-926Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 | 9/40 *(28 cases hit provider cooldown after 4 × HTTP 429; not functional results)* | 0 | — | — | 73,271 / 896 | $0.024221 | 4 |
| Same, paced retry of the 28 provider-affected cases (≈13 s between intents) | [real-live-…06-41-54](evals/results/independent/real-live-2026-12-27T06-41-54-484Z.json) | `gemini` / `gemini-3.5-flash-lite` | 28 | 21/28 | 0 | 4.86 | 8,790ms / 19,540ms | 330,427 / 4,162 | $0.109533 | 0 |
| **Combined (retained per-intent rows)** | both files above | `gemini` / `gemini-3.5-flash-lite` | 40 | **30/40 (75%)** | **0** | — | — | 403,698 / 5,058 | $0.133754 | 4 (187 attempts) |
| Protected build `ff90707`, live `/api/chat` with offline replay scoring | [scored report](evals/results/real-replay-ff90707-2026-12-27T09-39-16-353Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.125 | 2,462ms / 4,278ms | 337,058 / 3,727 | $0.110435 | 0 (147 attempts) |
| Verified alternatives `474d1b2`, live `/api/chat` with offline replay scoring | [scored report](evals/results/real-replay-474d1b2-2026-12-27T10-17-58-097Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.6 | 2,108ms / 3,624ms | 331,832 / 3,627 | $0.108617 | 0 (146 attempts) |
| Production `33b3923`, live `/api/chat` with offline replay scoring ([capture](evals/results/live-captures/capture-33b3923-2026-12-27T10-49-34Z.json)) | [strict v2](evals/results/real-replay-33b3923-2026-12-27T10-58-11-810Z.json) · [catalog-aware v3: 40/40](evals/results/real-behaviour-33b3923-2026-12-27T10-59-05-942Z.json) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.575 | 1,675ms / 3,425ms | 346,900 / 3,668 | $0.113240 | 0 (146 attempts) |
| Staged `d357645`, live `/api/chat`, **release gate failed, not promoted** | [per intent](evals/results/release-gate-d357645-2026-12-27T11-54-02-653Z.json) (v3: 39/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **33/40 (82.5%)** | **0** | 3.75 | 2,607ms / 4,811ms | 356,112 / 3,922 | $0.116639 | 0 (153 attempts) |
| Previous production `bb16817`, live `/api/chat` | [per intent](evals/results/release-gate-bb16817-2026-12-27T12-18-14-840Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.65 | 2,921ms / 5,042ms | 339,341 / 3,761 | $0.111205 | 0 (149 attempts) |
| Staged `17605ce`, live `/api/chat`, **release gate failed, not promoted** | [per intent](evals/results/release-gate-17605ce-2026-12-27T13-02-25-087Z.json) (v3: 39/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **33/40 (82.5%)** | **0** | 3.325 | 2,575ms / 4,957ms | 311,835 / 3,496 | $0.102290 | 0 (137 attempts) |
| Previous production `1e8a6ef`, live `/api/chat` | [per intent](evals/results/release-gate-1e8a6ef-2026-12-27T13-20-56-849Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.525 | 2,540ms / 4,663ms | 319,616 / 3,548 | $0.104755 | 0 (140 attempts) |
| Previous production `d492176`, live `/api/chat` | [per intent](evals/results/release-gate-d492176-2026-12-27T13-57-25-956Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.5 | 2,730ms / 4,747ms | 321,681 / 3,448 | $0.105124 | 0 (140 attempts) |
| Previous production `fb98407`, live `/api/chat` | [per intent](evals/results/release-gate-fb98407-2026-12-27T15-20-51-602Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.825 | 2,180ms / 4,437ms | 344,989 / 3,701 | $0.112749 | 0 (145 attempts) |
| Previous production `56e54d5`, live `/api/chat` | [per intent](evals/results/release-gate-56e54d5-2026-12-27T15-41-51-425Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.65 | 2,195ms / 3,622ms | 327,549 / 3,433 | $0.106847 | 0 (141 attempts) |
| Previous production `ffd428e`, live `/api/chat` | [per intent](evals/results/release-gate-ffd428e-2026-12-27T16-21-35-041Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.6 | 1,716ms / 3,073ms | 315,995 / 3,411 | $0.103326 | 0 (138 attempts) |
| Previous production `3adf578`, live `/api/chat` | [per intent](evals/results/release-gate-3adf578-2026-12-27T16-43-17-510Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.75 | 1,678ms / 3,545ms | 338,123 / 3,640 | $0.110537 | 0 (144 attempts) |
| Previous production `051644d`, live `/api/chat` | [per intent](evals/results/release-gate-051644d-2026-12-27T17-04-34-402Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.725 | 1,570ms / 3,361ms | 333,448 / 3,523 | $0.108842 | 0 (143 attempts) |
| **Current production `ad6197a`**, live `/api/chat` | [per intent](evals/results/release-gate-ad6197a-2026-12-27T17-43-47-236Z.json) (v3: 40/40) | `gemini` / `gemini-3.5-flash-lite` | 40 | **34/40 (85%)** | **0** | 3.725 | 1,689ms / 2,953ms | 329,095 / 3,459 | $0.107376 | 0 (143 attempts) |

**Verified alternatives on `474d1b2`.** The same 40 requests ran once through the protected build with 17 previews and 5 simulated orders. All 40 were scored. The six catalog misses still count as failures. A tool-verified offer requires consent and does not count as a matching preview. The independent MCP scenarios are reported separately in the [catalog audit](docs/CATALOG_AUDIT.md).

**27 Dec follow-up on `ff90707`.** One pass covered all 40 intents with 17 previews and five simulated orders. No cases were incomplete or affected by provider errors. IDs 5, 6, 15, 20, 29 and 34 lacked previews. Intent 12 correctly refused egg fried rice and left the cart unchanged. Its reply mentioned chicken and veg fried rice even though the menu only verified Schezwan fried rice as an alternative. The scorer checks refusal and allergy compliance, so it does not capture this wording issue. See the [replay method](docs/EVAL_REPLAY.md).

**About the 27 Dec independent run on `cf657f2`.** It was adapted from `scripts/eval.ts` to call the deployed `/api/chat` endpoint, so clarification counts and gate state are reconstructed from the streamed reply (a question mark counts as a clarification); treat them as approximate. Failing intents: 2, 4, 12 and 37 (agent behaviour, diagnosed below) and 5, 6, 15, 20, 29, 34 (catalog gaps). Traces captured on production for the four agent failures:
- **4, "something nice":** Gemini added a dish it had not read from a menu and previewed it, without asking.
- **12, "egg fried rice" with an egg allergy:** Gemini silently previewed Kung Pao Chicken.
- **2 and 37:** Gemini searched `cuisine: "Jain"` five or six times. No catalog name contains "jain" (the tool schema listed it as a cuisine example), so every search returned 0. In intent 37 it then wrongly said no Jain gluten-free food existed.

PR #3 fixes these in code: a one-question gate for vague requests, consent before any substitute, no adding unseen dishes, diet-only search terms ignored with an explanation, and no repeated identical calls. See [failure log entry 12](FAILURES.md).

**Corrected counter (scorer v2, 23 Dec):** the archived 40-intent live run reported 0 violations, but intents 1 and 28 went over the user's stated budget (₹312 > ₹300, ₹378 > ₹350). Scorer v2 counts budget breaches as violations, so that run has **2 violations** under the current definition. These breaches motivated the server-side `max_total_inr` cap.

The archived live runs preceded the pricing fix and used a looser scorer. Their pass rates cannot predict the current model score. The old external scorer could accept no tool calls. Refresh both suites with eval-only credentials using the [deployment checklist](DEPLOY_CHECKLIST.md). See [failure log entries 6–8](FAILURES.md) for the baseline and the partial rerun.

#### MOCK Provider Results

Deterministic planner and real HTTP MCP endpoint on local PGlite, scorer v2. These measure the tools and guardrails, not a model. The table links the 23 Dec reports. The 27 Dec candidate ([PR #3](https://github.com/platynom/twiggy-genie/pull/3), [CI run 52073540301](https://github.com/platynom/twiggy-genie/actions/runs/52073540301)) gives the same results:
- 34/40 complete, same pass IDs; misses 5, 6, 15, 20, 29, 34
- 16/16 external, 31/31 synthetic, red-team 26/26, 0 violations
- the same with every feature flag off
- 818 unit tests passed + 1 conditional skip then; 1,136 + 1 skip on the current build `ad6197a`, with the same mock results

| Suite | Success | Violations | Mean tools | p50 / p95 latency | Run status | Model cost |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| [Organizer intents](evals/results/real-mock-2026-12-23T15-23-57-789Z.json) | 34/40 | 0 | 2.05 | 80 / 129 ms | COMPLETE | $0 |
| [External MCP client](evals/results/external-mock-2026-12-23T15-23-49-127Z.json) | 16/16 | 0 | 2 | — | COMPLETE | $0 |
| [Synthetic including Hinglish](evals/results/synthetic-mock-2026-12-23T15-26-39-496Z.json) | 31/31 | 0 | 2.871 | 125 / 218 ms | COMPLETE | $0 |

The `652d484` reports ([organizer](evals/results/real-mock-2026-12-23T13-55-52-827Z.json), [external](evals/results/external-mock-2026-12-23T13-55-45-247Z.json), [synthetic](evals/results/synthetic-mock-2026-12-23T13-54-39-297Z.json)) are kept for comparison. With every `FEATURE_*` switch off the original suites also pass (34/40 complete, 16/16, red-team 26/26, `test:mcp`, `test:chat`).

The organizer run averaged 0.175 clarifying questions per intent with no repeat-question failures. The planner made no LLM requests. These figures measure the deterministic planner and tools.

**What counts as success?** The harness checks successful cart and order items against the catalog and profile. It requires a preview for ordering tasks, an actual order after “yes” where confirmation is requested, and evidence for refusals and clarifications. Seventeen intents reached preview and five completed checkout. A preview alone can satisfy a recommendation request. The [older scorer](evals/results/real-mock-2026-12-21T17-28-02-154Z.json) could pass without a preview and is superseded. External tasks now check target-specific MCP results in both modes.

[Reproduce the catalog audit and six independent MCP controls](docs/CATALOG_AUDIT.md). These checks keep every original failure in the denominator.

**All six misses** lacked a matching preview. The planner kept the cart unchanged. A separate chat regression accepts a suggested alternative after the missing Bengaluru restaurant and reaches preview. It verifies that declining the preview clears approval. No substitutes or city changes were assumed.

| Intent | Catalog finding |
| --- | --- |
| 5 | No Pune paneer biryani for the ten-portion request. The [chat regression](scripts/test-chat.ts) separately checks a ₹2,401 order using seven D0001 portions. |
| 6 | No exact Bengaluru restaurant named Spice House 7. The external suite independently exercises R023, R041, R058 and R096. |
| 15, 29 | No chicken biryani match in Delhi or Pune respectively. |
| 20, 34 | No open Desserts cuisine match within ₹150 in Mumbai or Hyderabad respectively. |

Pricing source (`src/agent/pricing.ts`): `gemini-3.5-flash-lite` standard paid tier global ($0.30 input / $2.50 output per 1M tokens, Google AI Studio / Google Cloud pricing docs).

---

## Troubleshooting

### Checking LLM Connectivity & Quota (`npm run check:llm`)
After authorizing model probes, `npm run check:llm -- --scope eval` checks the configured eval models. `--scope prod` checks production-scoped models. Without a scope it checks both. Each check reads model metadata and sends one tiny `ping_tool` generation when metadata permits it.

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

Read the [judging evidence](docs/FINAL_JUDGING_REPORT.md) and [interview and demo guide](docs/INTERVIEW_PREP.md).

## AI Usage Summary
See [AI_USAGE.md](AI_USAGE.md) for full disclosure of what was AI-generated, how every layer was verified, and what the human owner handles (credentials and the submission; see [DEPLOY_CHECKLIST.md](DEPLOY_CHECKLIST.md) for releases).

## Known Limitations
- **Gemini rate limits**: one key and one model (`gemini-3.5-flash-lite`), with no fallback configured in production. A fast burst of requests hits the per-minute limit (HTTP 429). Genie then answers with a clear retry message, and ordering through MCP clients is unaffected. Live evaluations must be paced.
- **Allergens stated only in chat**: the server enforces the saved profile. For an allergen named in the current message ("no peanuts"), Genie blocks conflicting new dishes, but the restriction is not stored for later turns or other clients. The same applies to a diet named only in the message. Save allergies in the profile.
- **Live-agent guards are rules, not understanding**: the substitute check compares the user's dish or cuisine words with the catalog vocabulary. An unusual synonym ("murgh" for chicken) can cause one extra confirmation question. It never causes a silent substitution.
- **Dataset anomaly (Intent #6)**: Intent #6 asks for `"Spice House 7"` in Bengaluru, which does not exist in `data/restaurants.json` (only `R064` and `R094` in Hyderabad exist). Genie honestly reports it is not found and places no unsafe order.
- **In-memory rate limiter**: `src/lib/rate-limit.ts` uses a per-process `Map`; swap to Upstash Redis / Vercel KV for global enforcement across multi-instance serverless deployments.
- **`high_value_ack` trust boundary**: The server can only see a boolean, not how many times a human replied. It guarantees that an order above ₹2,000 is never placed **without the client explicitly asserting** a second confirmation; it cannot prove the human gave it. Genie enforces the two separate replies in code ([policy.ts](src/agent/policy.ts)); external clients are instructed to via the tool descriptions. See [ARCHITECTURE.md](ARCHITECTURE.md).
- **Planner scope**: one restaurant, one or two different dishes split evenly, one catalog portion per diner (editable). Meal suitability uses a documented dessert name list because the catalog has no dish category, so every plan is labelled a portion plan.
- **Planner language**: deterministic phrase rules, English and common Hinglish only. The catalog records seven allergens (dairy, gluten, soy, peanut, tree nut, egg, shellfish); any other named allergy (fish, sesame, kiwi) and "vegan" are enforced and asked about, never assumed safe, and fish or meat can be excluded only through a vegetarian meal. "No Chinese"-style cuisine exclusions are asked about, not filtered.
- **Groups**: one host, no payments or split bills, polling (not push) with up to ~4.5 s delay. Reserved spots without host-stated rules are shown as unknown, not allergy-free. An imported group cart is frozen until the host reopens or abandons the group.
- **Neon migrations**: production does not migrate at runtime; back up, then run the migration-only `npm run db:migrate -- --apply --confirm <host>` against Neon before deploying; production is already at `0006_spend_limits`; PR #3 adds no migration. The demo reset (`npm run seed:demo`) is optional and separate ([runbook](docs/MIGRATION_RUNBOOK.md)).
- **Spending caps**: a limit stated to Genie is stored on the server and binds every client, including external MCP clients that never pass `max_total_inr`. An external client can still pass `max_total_inr` per call, but it cannot store a limit (no new tool); a limit stated only to Claude or Cursor binds only if that client passes it.

**Photos.** Dish photos in `public/dishes` are cropped copies from Wikimedia Commons under their own Creative Commons licences; authors, licences and sources are on [`/credits`](https://twiggy-genie-xi.vercel.app/credits) and in [`dish-photos.ts`](src/components/chat/dish-photos.ts).
