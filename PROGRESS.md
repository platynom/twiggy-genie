# Progress Checkpoint (`PROGRESS.md`)

- **Project location**: `C:\Users\Admin\dev\twiggy-genie` (shortcut at `C:\Users\Admin\Documents\twiggy-genie.lnk`)
- **Why outside Documents**: `C:\Users\Admin\Documents` has `.tmp.driveupload` and active Google DriveFS sync.
- **GitHub remote**: pushed to `https://github.com/platynom/twiggy-genie` (public)
- **Real `data/` check**: Empty (only `.gitkeep`). Using `fixtures/synthetic/` via `SEED_SOURCE=synthetic` for dev/tests until real contest files are placed in `data/`.
- **LLM API keys**: None configured yet (`GEMINI_API_KEY`, `GROQ_API_KEY`). Live-LLM verification is **PENDING**.

## Phase Checklist

- [x] **Item 2 — Real-data profiler (`scripts/inspect-data.ts`, `docs/DATASET_PROFILE.md`)** (verified against `fixtures/synthetic/` in unit test + empty-state run on `data/`)

## Real-Data Switch Checklist (when contest files arrive in `data/`)

1. `npm run inspect:data` (writes `docs/DATASET_PROFILE.md` with fields, null rates, vocabularies, ranges, injection hits)
2. Update `src/data/adapter.ts` & mark `docs/DATASET_NOTES.md` as `VERIFIED`
3. `npm run seed`
4. `npm test`
5. `npm run redteam`
6. `npm run eval -- --provider live` & `npm run eval:external -- --provider live` (once API keys are set)

- [x] **Phase 1 — Scaffold, schema, migrations, data adapter, synthetic fixture** (verified: 12 restaurants, 80 dishes, 10 intents; idempotent re-seed; real seed fails clearly on empty `data/`)
- [x] **Phase 2 — Auth, sessions, profile, `/api/eval/token`, core auth REST routes** (verified live: signup/login/logout/profile/tokens + eval token city normalization & unknown-city 400 + SWC WASM Windows fallback via `scripts/next-run.mjs`)
- [x] **Phase 3 — Domain services, guardrails, simulator, commerce REST API, vitest unit tests** (verified: 24/24 tests pass in 3.7s, lint & typecheck green)
- [x] **Phase 4 — Remote stateless MCP server at `/mcp` (8 tools, zod input+output schemas) + SDK client test** (verified live: 401 without token, all 8 tools with `structuredContent` via `StreamableHTTPClientTransport`)
- [x] **Phase 5 — Red-team suite (`scripts/redteam.ts`, 20 trap scenarios, target 0 violations)** (verified live: **20/20 passed, 0 violations**)
- [x] **Phase 6 — Genie agent + UI** (verified: `typecheck`, `lint`, `36/36` unit tests, `npm run build` 21 routes, live 3-turn `/api/chat` SSE smoke over `/mcp`; live LLM keys `PENDING`)
- [x] **Phase 7 — Evals (synthetic mock baseline verified; live LLM / real 40 intents `PENDING`)** (Run 1: 16/25 [64%], 0 violations → fixed search token matching + dish overlap scoring → Run 2: **25/25 [100%], 0 violations**, avg 3.4 tool calls, p50 147ms / p95 221ms)
- [x] **Phase 8 — Good-to-have G1–G3** (verified: G1 inline safety badges & expandable tool args, G2 `GET /api/preferences/usual` with allergen re-check + unit test, G3 `GET /api/orders/[id]/stream` SSE pushed live into chat; `37/37` tests pass)
- [x] **Item 1 — LLM readiness (`GEMINI_MODEL`/`GROQ_MODEL`, `npm run check:llm`, `npm run eval:external`, explicit `--provider`)** (verified: `40/40` tests, `eval:external --provider mock` **16/16, 0 violations**, `eval:synthetic --provider mock` **25/25, 0 violations**; live LLM `PENDING`)
- [x] **Item 3 / Phase 10 — Bonus (Hinglish, IST time-of-day suggestions, Web Speech voice)** (verified: `45/45` unit tests, `23/23` redteam, `31/31` synthetic mock evals, 0 violations)
- [x] **Item 4 — "Connect an Assistant" page (`/connect`) & token revocation (`DELETE /api/tokens/[id]`)** (verified: `tokens.test.ts` + live mint→`/mcp` 200→revoke→`/mcp` 401)
- [x] **Item 5 — GitHub Actions CI (`.github/workflows/ci.yml`) + README CI badge + final verification sweep**

## How to Resume

1. Check `data/` for real contest JSON/CSV files.
2. Ensure no dev server is running when seeding PGlite (`npm run seed:synthetic` or `npm run seed`).
3. Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run redteam` (with dev server running).
