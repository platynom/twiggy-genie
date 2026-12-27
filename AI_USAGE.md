# AI Usage Disclosure (`AI_USAGE.md`)

## What Was Generated with AI Assistance
- Project scaffold, pinned `package.json`, Drizzle schema & migrations (`drizzle/0000_*.sql`, `drizzle/0001_modern_mac_gargan.sql`, shared `AppDb` for PGlite + Neon `neon-serverless` Pool), dual-schema data adapter (`src/data/adapter.ts`) preserving real contest IDs (`R001`–`R120`, `D0001`–`D3000`), dataset profiler (`scripts/inspect-data.ts`), synthetic test fixture (`fixtures/synthetic/`), `scripts/next-run.mjs` Windows SWC WASM fallback, `src/lib/load-env.ts` ESM env loader, auth & `/api/eval/token` routes, per-IP + per-user rate limiter (`chat_user` 20/min), all `src/domain/*` guardrails & services (`total_inr = subtotal_inr` with zero unbriefed fees, canonical 7 allergens with singular `tree_nut` & `"nuts"` fail-closed, exact `veg_type` diet matrix, `is_open`-only open rule, 6 fixed city centroids, dish `prep_minutes` ETA, withheld MCP descriptions, sanitized display names, hard DB-profile delivery-address invariant, ACID `placeOrder` transaction, usual-order preference memory, IST time-of-day suggestions), thin Commerce REST & SSE routes, stateless `/mcp` server (8 tools with Zod input/output schemas), Genie agent loop + code-level confirmation gate + 429 exponential backoff + compacted tool observations + separate prod/eval keys + `NODE_ENV=production` mock lockout + `--max-requests`/`--intents` eval budget guards, `scripts/check-llm.ts`, `scripts/external-eval.ts`, `scripts/inspector-evidence.mjs`, `scripts/verify-prod-sanity.ts`, web UI (`/`, `/login`, `/signup`, `/profile`, `/connect`, `/chat` with split components under `src/components/chat/` and Web Speech API voice), `scripts/test-mcp.ts` (`R001`/`D0001`), `scripts/redteam.ts` (25 real-data scenarios), `scripts/eval.ts` (40 real intents + separate `eval:synthetic`), Vitest suites (59 tests), `.github/workflows/ci.yml`, `README.md`, `ARCHITECTURE.md`, `What/Why/Called-by` module headers across `src/`, and `docs/WALKTHROUGH_NOTES.md` (incl. End-to-End Request Trace).

## What Was Verified and How
- Dependency peer compatibility checked directly against the npm registry (`npm view`).
- Real dataset (`data/`) profiled via `npm run inspect:data` (`docs/DATASET_PROFILE.md`) and seeded idempotently twice (`120 restaurants, 3,000 dishes, 40 intents`).
- All database, auth, domain, MCP, red-team, and eval behaviors verified with real commands: `npm run typecheck`, `npm run lint`, `npm test` (`59/59`), `npm run build`, live `npm run test:mcp` (`R001`/`D0001`, `total=₹343` no fee), live `npm run redteam` (`24/25, 1 SKIPPED-in-prod, 0 violations` on production; `25/25, 0 violations` locally), pre-FIX-1 live `eval:external` (`16/16, 0 violations`) & live 40-intent baseline (`38/40, 0 violations`), post-FIX-1 mock evals (`16/16` external, `40/40` real), GitHub Actions CI (`50786158518` GREEN), and **production deployment on Vercel (`sin1`, `https://twiggy-genie-xi.vercel.app`) + Neon (`aws-ap-southeast-1`)** including a 10m42s idle cold-start `POST /mcp` test (**2,090ms**).

## What Was Deliberately NOT Done by AI / Still Requires Human Input
- **Real contest dataset (`data/`)**: Downloaded and supplied by the human owner from the contest dashboard (behind login), then adapted and committed intact.
- **API keys (`.env.local`) & Neon auth**: Supplied/approved by the human owner; ignored by git and never printed or committed.
- **Vercel ↔ GitHub Login Connection**: One-time browser action at `https://vercel.com/account/login-connections` to enable push-to-`main` auto-deploy.
- **Post-FIX-1 live evals**: Neither `GEMINI_API_KEY_EVAL` nor `GROQ_API_KEY_EVAL` is set (and production `GEMINI_API_KEY` is at Google AI Studio's Free Tier 500 RPD cap and intentionally not burned for evals).
- **Groq fallback key (`GROQ_API_KEY`)**: Not yet added to `.env.local` or Vercel production.

- Pre-submission hardening: Updated eval-token provisioning and unserved-city search, including route tests and red-team scenario 3.

- Pre-submission hardening: Aligned live ask-vs-act guidance with the agent loop, added clarification scoring, and corrected the walkthrough.

- Pre-submission hardening: Added idempotent seeding and README login details for three public demo profiles.

- Pre-submission hardening: Added 20 English and Hinglish confirmation cases and handled a trailing na after a complete affirmative.

- Pre-submission hardening: Audited feature claims against code and tests, updated client setup and documented the deployed architecture.

- Pre-submission hardening: Drafted the three-line submission copy and a source-linked walkthrough covering the confirmation gate, clarification and a measured eval failure.

- Pre-submission hardening: Added the owner runbook for Vercel, Neon demo seeding, production verification, eval-only refreshes and the incognito review.

## Round 2 regression review

Codex compared the organizer inputs, reviewed diet classification, search ETA and checkout consistency, and changed the shared domain, Genie loop, chat controls, eval scoring, tests, CI and documentation. It ran the local MCP and SSE flows with simulated orders. Both eval runners now require isolated credentials for live mode. The current model-backed refresh and production checks remain with the owner. See the [reports](README.md#eval-results).

Codex audited the six unmatched intents against the complete organizer catalog, implemented and exercised constrained substitute approval, and prepared the judging report and interview guide. The deployment and runtime checks use the existing Vercel project and documented public demo accounts.

## Independent review fixes (23 Dec 2026)

An external review was run with ChatGPT; Claude (Opus 5.5) reproduced each finding, implemented the fixes in this repository, and verified them with the full local sequence (typecheck, lint, unit tests, build, real-catalog seed, `test:mcp`, `test:chat`, model-route smoke, `redteam`, external and organiser mock evals with `--require-complete`, synthetic eval on a fresh database) before each push. Not done by AI: deploying to production, running live-model evals, and spending any paid quota; those remain owner steps in `DEPLOY_CHECKLIST.md`.

## Feature slices (23 Dec 2026)

Claude (Opus 5.5) implemented the five slices from the owner's implementation brief on branch `feature/wow-slices`: cross-client cart continuity, "Why this?" evidence, "What the assistant saw", the deterministic meal planner with persisted cart constraints, and shared-link group orders, plus release switches, migrations `0003`/`0004`, docs and the demo script. Each slice was verified before its commit with the full local sequence (typecheck, lint, unit tests, build, real-catalog seed, `test:mcp`, `test:chat`, `test:continuity`, `test:plan`, `test:groups`, model-route smoke, red-team, external and organiser mock evals with completeness gates) plus real-Chrome checks driven by `playwright-core` from outside the repository. The MCP checks use the official SDK client; no real Claude or Cursor connector was exercised for these features. Not done by AI: pushing, deploying, migrating Neon, running live-model evals or spending quota. Those remain owner steps.

## Final review passes (24–25 Dec 2026)

Independent reviews (run by the owner with ChatGPT) supplied regression tests, kept verbatim in `tests/domain/release-review.test.ts` and `tests/domain/planner-language.test.ts`. Claude (Opus 5.5) reproduced every failure, fixed the causes, added variants, verified locally and on GitHub Actions, and pushed to the draft PR on the owner's instruction. Not done by AI: merging, deploying, migrating Neon, live-model evals, speech or real-assistant (Claude, Cursor) checks.

## Redesign, fix pass and live stabilization (26–27 Dec 2026)

- **Claude (Opus 5.5)** did the frontend redesign (PR #2), the spending-limit, budget-meter and home-intent fix pass (merged in `cf657f2`), and the live-agent stabilization (PR #3). For PR #3 it captured live Gemini traces on production through fresh evaluation accounts, about 26 model attempts. These traces located the causes of intents 2, 4, 12 and 37.
- **Catalog-aware evaluation (27 Dec):** Claude (Opus 5.5) designed and wrote scorer v3, the feasibility engine and its 46 tests, ran the 40-intent live Gemini capture on production `33b3923` through the in-app browser (146 model requests, about $0.11), scored it with v2 and v3, ran the six supplemental MCP controls, and found and corrected a defect in its own first v3 scoring (disclosed in [EVALUATION_METHODOLOGY.md](docs/EVALUATION_METHODOLOGY.md)). The owner approved the work and saved the capture file. Both scorers are ours, not the organizers'.
- **The owner, using ChatGPT**, ran the independent 40-intent live evaluation in `evals/results/independent/`.
- **Not done by AI up to PR #4:** merging, production deployment, Neon changes, the hackathon form. The final release below differs.
- **Final release (27 Dec):** on the owner's instruction, Claude merged PRs #5 to #12 and staged five builds for the release gate. `d357645` and `17605ce` failed their live gates and were not promoted; `bb16817`, `1e8a6ef` and then `d492176` (voice input) passed and were promoted through the owner's signed-in Vercel dashboard. Claude ran the five 40-intent live evaluations, reviewed live conversations with disposable users, and ran the live-site checks. The owner completed the identity check and submits the hackathon form.
- **Multilingual conversations (27 Dec, evening):** the owner supplied an independent benchmark (103 conversations designed by GPT-6.3 Astra, runner by GPT-6.2 Sol). Claude mapped it to the organizer catalog, wrote the full-application runner and scorer, ran it live, fixed the causes (PRs #14 to #19), wrote and froze 36 holdout conversations, and released `fb98407` and then `56e54d5` after both passed the 40-intent gate. A last fix from the owner's own live chat (PR #22) shipped as `ffd428e` after the same gate. Live Gemini use for this work was about $2.35 at list price.
- **Planner buttons and visual redesign (27 Dec, night):** Claude fixed the planner buttons (PR #24) after the owner reported them, and designed and built the marigold and thali look (PR #25) from the owner's brief, with original SVG illustrations. The owner approved the design before release. Both builds passed the 40-intent gate, about $0.22 more. The bright chat page (PR #27) followed the same way: Claude chose and checked the Wikimedia Commons photos, built the availability tiles and the mic that stays on; the owner approved the design, then the 40-intent gate passed (about $0.11).
