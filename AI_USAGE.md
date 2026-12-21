# AI Usage Disclosure (`AI_USAGE.md`)

## What Was Generated with AI Assistance
- Project scaffold, pinned `package.json`, Drizzle schema (`neon-serverless` Pool + PGlite shared `AppDb`), data adapter, dataset profiler (`scripts/inspect-data.ts`), synthetic test fixtures (`fixtures/synthetic/`), `scripts/next-run.mjs` Windows SWC WASM fallback, auth & `/api/eval/token` routes, per-IP rate limiter, all `src/domain/*` guardrails & services (withheld MCP descriptions, name sanitization, ACID `placeOrder` transaction, usual-order preference memory, IST time-of-day suggestions), thin Commerce REST & SSE routes, stateless `/mcp` server (8 tools with Zod input/output schemas), Genie agent loop + code-level confirmation gate + env-configurable Gemini/Groq/mock providers, `scripts/check-llm.ts`, `scripts/external-eval.ts`, web UI (`/`, `/login`, `/signup`, `/profile`, `/connect`, `/chat` with Web Speech API voice), `scripts/test-mcp.ts`, `scripts/redteam.ts` (23 scenarios), `scripts/eval.ts` (31 synthetic intents incl. 6 Hinglish), Vitest suites (46 tests), `.github/workflows/ci.yml`, `README.md`, `ARCHITECTURE.md`, and `docs/WALKTHROUGH_NOTES.md`.

## What Was Verified and How
- Dependency peer compatibility checked directly against the npm registry (`npm view`).
- All database, auth, domain, MCP, and red-team behaviors verified via real commands (`npm run typecheck`, `npm run lint`, `npm test`, live HTTP calls, live MCP SDK client calls, and `npm run redteam`).

## What Was Deliberately NOT Done by AI / Still Requires Human Input
- **Real contest dataset (`data/`)**: Must be downloaded by the human owner from the contest dashboard (behind login). No fake dataset was placed in `data/` or misrepresented as real.
- **LLM API keys (`GEMINI_API_KEY`, `GROQ_API_KEY`)**: Not present in the environment; must be added locally to `.env.local` for live Genie agent and eval runs.
- **Hosting / Deployment**: Deliberately deferred per instructions.
