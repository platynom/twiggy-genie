# Progress Checkpoint (`PROGRESS.md`)

- **Project location**: `C:\Users\Admin\dev\twiggy-genie` (shortcut at `C:\Users\Admin\Documents\twiggy-genie.lnk`)
- **Why outside Documents**: `C:\Users\Admin\Documents` has `.tmp.driveupload` and active Google DriveFS sync.
- **GitHub remote**: pushed to `https://github.com/platynom/twiggy-genie` (public)
- **Real `data/` status**: **VERIFIED & COMMITTED** (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents across 6 cities; profiled in `docs/DATASET_PROFILE.md`, marked `VERIFIED` in `docs/DATASET_NOTES.md`).
- **LLM API status**: `GEMINI_API_KEY` present in `.env.local` (never committed); `GROQ_API_KEY` absent. Default Gemini model switched to `gemini-3.5-flash-lite` (verified via `npm run check:llm`). Live `eval:external` (**16/16, 0 violations**) and live 40-intent baseline (**38/40, 0 violations**) completed; full 40/40 post-fix live re-run is **PENDING** Google AI Studio Free Tier 500 RPD quota reset (~23h26m) or `GROQ_API_KEY`.

## Phase & Real-Data Checklist

- [x] **Phase 1 — Scaffold, schema, migrations, data adapter, synthetic fixture**
- [x] **Phase 2 — Auth, sessions, profile, `/api/eval/token`, core auth REST routes**
- [x] **Phase 3 — Domain services, guardrails, simulator, commerce REST API, Vitest unit tests**
- [x] **Phase 4 — Remote stateless MCP server at `/mcp` (8 tools, Zod input+output schemas)**
- [x] **Phase 5 — Red-team suite (`scripts/redteam.ts`, 0 violations)**
- [x] **Fixes A–C — Withheld MCP descriptions, ACID transaction + `neon-serverless` Pool, per-IP rate limiting**
- [x] **Phase 6 — Genie agent + UI**
- [x] **Phase 7 — Evals (synthetic mock baseline 16/25 → 25/25 → 31/31 w/ Hinglish)**
- [x] **Phase 8 — Good-to-have G1–G3**
- [x] **LLM Readiness (`GEMINI_MODEL`/`GROQ_MODEL`, `check:llm`, `external-eval`, explicit `--provider`)**
- [x] **Real-Data Profiler (`scripts/inspect-data.ts`, `docs/DATASET_PROFILE.md`)**
- [x] **Phase 10 Bonus — Hinglish, IST time-of-day suggestions, Web Speech voice**
- [x] **`/connect` Page & Token Revocation (`DELETE /api/tokens/[id]`)**
- [x] **GitHub Actions CI (`.github/workflows/ci.yml`, updated to real `npm run seed`)**
- [x] **Real-Data Step 0 — `@next/env` ESM fix (`src/lib/load-env.ts`), live `check:llm` PASS on `gemini-3.5-flash-lite`** (`62d7502`)
- [x] **Real-Data Step 1 — Real schema (`drizzle/0001_modern_mac_gargan.sql`), adapter, idempotent seed (120/3,000/40)** (`8a15856`)
- [x] **Real-Data Steps 2–3 — Canonical 7 allergens (`tree_nut` singular, `"nuts"` fail-closed, unknown verbatim) & exact `veg_type` diet matrix** (`2d213d4`)
- [x] **Real-Data Steps 4–5 — `is_open`-only open rule, 6 fixed city centroids, dish `prep_minutes` ETA, `0..5` spice scale** (`8b8b96b`)
- [x] **Real-Data Step 6 — Hard profile-only delivery address invariant, `test:mcp` (`R001`/`D0001`), real-data `redteam` (25/25, 0 violations incl. all 6 real injected restaurants)** (`f182a67`)
- [x] **Real-Data Step 7 — 40-intent real eval checkers (8 `expect` keys), real-data `external-eval`, 429 exponential backoff, mock evals (`16/16` external, `40/40` real)** (`f8f75d3`)
- [x] **Real-Data Step 8 — Live Gemini evals (`external` 16/16, baseline 38/40, 0 violations), top-3 fixes, partial post-fix re-run (`12/12` before 500 RPD cap)** (`eed6d52`)
- [x] **Real-Data Step 9 — Commit `data/`, update CI & docs, final full verification sweep**

## Pending (Human / Next Session)
1. **Full 40/40 post-fix live re-run**: Wait for Google AI Studio Free Tier 500 RPD reset (~23h26m), upgrade to paid tier, or add `GROQ_API_KEY` to `.env.local`, then run `npm run eval -- --provider live`.
2. **Production hosting**: Deferred per instructions — deploy to Vercel + Neon following [ARCHITECTURE.md](ARCHITECTURE.md) § "Hosting Next Steps".

## How to Verify Locally
1. `npm run seed` (ensure dev server is stopped so PGlite is unlocked)
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
3. Start `npm run dev` (with `ALLOW_TEST_TTL_OVERRIDE=true` for red-team TTL test) and run `npm run test:mcp`, `npm run redteam`, `npm run eval:external -- --provider mock`, `npm run eval -- --provider mock`.
