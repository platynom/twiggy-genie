# Progress Checkpoint (`PROGRESS.md`)

- **Project location**: `<repo>` (with a shortcut in Documents)
- **Why outside Documents**: The synced Documents folder has `.tmp.driveupload` and active Google DriveFS sync.
- **GitHub remote**: pushed to `https://github.com/platynom/twiggy-genie` (public)
- **Real `data/` status**: **VERIFIED & COMMITTED** (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents across 6 cities; profiled in `docs/DATASET_PROFILE.md`, marked `VERIFIED` in `docs/DATASET_NOTES.md`).
- **LLM API status**: `GEMINI_API_KEY` present in `.env.local` (never committed), currently at Google AI Studio Free Tier 500 RPD cap (`Please retry in 21h1m58s` at last `check:llm`). `GEMINI_API_KEY_EVAL`, `GROQ_API_KEY`, and `GROQ_API_KEY_EVAL` are absent. Prod key is protected (no eval run burned against it).

- **Production URL**: **https://twiggy-genie-xi.vercel.app** (Vercel `sin1`)
- **Neon Postgres**: Project `twiggy-genie`, region `aws-ap-southeast-1` (Singapore), PG 18, pooled `DATABASE_URL`, `idleTimeoutMillis: 10_000` (no keep-alive pinging). Seeded real dataset: `restaurants=120, dishes=3000, intents=40`.
- **LLM API status**: `GEMINI_API_KEY` present in `.env.local` & Vercel prod (never committed), currently at Google AI Studio Free Tier 500 RPD cap. Prod `/api/chat` cleanly fails fast in ~7.3s returning `RATE_LIMIT_USER_MESSAGE` (no 504 timeout, no mock fallback).

## Completed Checklist

- [x] **Phases 1–10 + Real-Data Steps 0–9**
- [x] **FIX 1 — Removed invented ₹40 surcharge (`total_inr = subtotal_inr`) + non-brief audit** (`102481c`)
- [x] **FIX 2 — Separate `*_EVAL` keys, `NODE_ENV=production` mock lockout, eval budget guards, `/api/chat` 20/min rate limit** (`f65dcc2`)
- [x] **Housekeeping — CI green (`50786158518`), committed eval summaries, README audit + Troubleshooting** (`e03f1af`)
- [x] **Deploy Prep — Serverless Neon pool, lazy PGlite, batched seed, `maxDuration=60`, `redteam` `SKIPPED-in-prod`** (`4abf8aa`)
- [x] **Prod Timeout Fix — `isDailyQuotaError` fail-fast + 2s prod retry cap (`59/59` tests)** (`fdc41f2`)
- [x] **Production Deploy & Live Verification — Vercel (`sin1`) + Neon (`aws-ap-southeast-1`)**:
  - `GET /api/health`: `{"ok":true,"db":"neon","restaurants":120}`
  - Pages (`/`, `/signup`, `/login`, `/chat`, `/connect`): all HTTP 200
  - `test:mcp`: PASSED (`R001`/`D0001`, `total=₹343`)
  - `redteam`: **24/25 passed, 1 `SKIPPED-in-prod`, 0 violations**
  - `POST /api/chat`: HTTP 200 SSE (7,328ms) with exact `RATE_LIMIT_USER_MESSAGE` + live Dinner suggestions
  - SSE order stream: HTTP 200 `event: status` (`PLACED`, cancelled cleanly)
  - Cold-start `POST /mcp` (after 10m42s idle): **HTTP 200 in 2,090ms**
- [x] **Item 2 — Real-Client Evidence (MCP Inspector CLI vs prod)**: `npm run evidence:inspector` wrote 6 sanitized files to `docs/evidence/inspector-cli-*.txt` (`0` token leaks verified) (`94841d7`)
- [x] **Item 4 — Production Sanity Verifier (`npm run verify:prod`)**: **16/16 passed** (`structuredContent` on all 8 tools, all required `{error_code, message, next_step}` errors, `/api/chat` HTTP 429 at req #21 with zero LLM tokens burned) (`ef7c0a8`)
- [x] **Item 5 — Explainability Pass**: Split `chat/page.tsx`, `providers.ts`, `order.ts`, and `mock-provider.ts` cleanly; removed stale untracked eval JSONs & unused `export`s; added `What / Why / Called by` headers to every file in `src/`; added End-to-End Request Trace to `docs/WALKTHROUGH_NOTES.md`.

## Pending (Human Actions)

The current command sequence is in [DEPLOY_CHECKLIST.md](DEPLOY_CHECKLIST.md).
1. **Groq fallback key (Item 1a)**: Add `GROQ_API_KEY` (and optionally `GROQ_MODEL`) to `.env.local` and Vercel prod to enable Groq fallback while Gemini is RPD-capped.
2. **Vercel ↔ GitHub login connection (Item 1b)**: Still returns `400: You need to add a Login Connection to your GitHub account first.` Add GitHub under `https://vercel.com/account/login-connections` and run `npx vercel git connect https://github.com/platynom/twiggy-genie --yes` so pushes to `main` auto-deploy.
3. **Post-FIX-1 live evals (Item 3)**: Neither `GEMINI_API_KEY_EVAL` nor `GROQ_API_KEY_EVAL` is set (production key intentionally NOT burned). Set an `*_EVAL` key, then run `npm run eval:external -- --provider live --max-requests 150` and `npm run eval -- --provider live --max-requests 150`.

## How to Verify Locally
1. `npm run seed` (ensure dev server is stopped so PGlite is unlocked)
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
3. Start `npm run dev` with `ALLOW_TEST_TTL_OVERRIDE=true` and `RATE_LIMIT_EVAL_TOKEN_PER_MIN=300`, then run `npm run test:mcp`, `npm run redteam`, `npm run eval:external -- --provider mock`, `npm run eval -- --provider mock`.

- Pre-submission hardening: Updated eval-token provisioning and unserved-city search, including route tests and red-team scenario 3.

- Pre-submission hardening: Aligned live ask-vs-act guidance with the agent loop, added clarification scoring, and corrected the walkthrough.

- Pre-submission hardening: Added idempotent seeding and README login details for three public demo profiles.

- Pre-submission hardening: Added 20 English and Hinglish confirmation cases and handled a trailing na after a complete affirmative.

- Pre-submission hardening: Audited feature claims against code and tests, updated client setup and documented the deployed architecture.

- Pre-submission hardening: Drafted the three-line submission copy and a source-linked walkthrough covering the confirmation gate, clarification and a measured eval failure.

- Pre-submission hardening: Added the owner runbook for Vercel, Neon demo seeding, production verification, eval-only refreshes and the incognito review.

## Round 2 checkout and evaluation review

- Added per-dish ETA and veg filters, profile row locking, atomic swaps and guard checks for egg declarations on meat dishes.
- Exercised shared-cart edits, confirmation, refusal and stale previews over HTTP with a real MCP client and the mock chat planner.
- Ran 105 tests, 25 guardrail scenarios and all eight MCP tools locally. The stricter mock evaluation recorded 34/40 real tasks, 16/16 external tasks and 31/31 synthetic tasks. See [results](README.md#eval-results) for the six failures.
- Pending owner deployment, browser verification and isolated live evals. Keep the previous live scores labelled historical.

## Release verification pass

- Reinstalled locked dependencies and verified 105 tests, the shared cart, 25 guardrails, 16 external mock tasks and 31 synthetic scenarios.
- The official mock rerun remained at 34/40 with zero observed violations. Mean tool calls moved from 1.95 to 2.05 after checking for alternatives. Measured mean latency moved from 169 ms to 105 ms across two independent local runs.
- Added interview, rubric and live demo evidence guides. Live provider recovery and current LIVE evaluation scores remain pending.
A mobile browser check exposed an overflowing navigation row and chat composer. The small-screen layout now wraps navigation and lets the chat field shrink within its grid.

## 23 Dec 2026 — independent review fixes

- Fixed: allergen spelling bypass (`tree-nuts`), user-stated spending caps (`max_total_inr`), CI passing on incomplete evals, eval scorer v2 (budget breaches are violations; unrelated substitutions fail), structured external-eval observations, explicit 50-per-dish limit, race-safe cancellation, two-turn ₹2,000 wording in tool descriptions, `npm run release:check`, docs truthfulness and removal of non-secret identifiers.
- Verified locally (mock, scorer v2): red-team 26/26, external 16/16 complete, organiser 34/40 complete with the six known catalog misses, synthetic 31/31.
- PENDING (owner): deploy the latest `main` and run `release:check` against production; refresh live evals with `*_EVAL` keys only (`--max-requests 150`).

## 26-27 Dec 2026: deployed, then live-agent stabilization

- Deployed (by the owner): PR #1 (`0cfb4d4`) and PR #2 (`cf657f2`, redesign plus spending-limit, budget meter, home-intent and planner-headcount fixes). Migration `0006_spend_limits` is applied on Neon. The 23 Dec "PENDING (owner)" items above are done.
- Independent live Gemini run on production `cf657f2`: 30/40, 0 observed violations. Failures were intents 2, 4, 12, 37 (agent) and 5, 6, 15, 20, 29, 34 (catalog gaps).
- PR #3 fixes the four agent failures in code: vague-request gate, substitute consent, no unseen dishes, diet-only search terms ignored, no repeated identical calls. Local mock suites unchanged and CI green. Live run of PR #3: not yet executed.

