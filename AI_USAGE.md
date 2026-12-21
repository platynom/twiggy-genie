# AI Usage Disclosure (`AI_USAGE.md`)

## What Was Generated with AI Assistance
- Project scaffold, pinned `package.json`, Drizzle schema, dual PGlite/Neon DB client, data adapter, synthetic test fixture (`fixtures/synthetic/`), `scripts/next-run.mjs` Windows SWC WASM fallback, auth & `/api/eval/token` routes, all `src/domain/*` guardrails & services, thin Commerce REST API routes, stateless `/mcp` server (8 tools with Zod input/output schemas), `scripts/test-mcp.ts`, `scripts/redteam.ts` (20 trap scenarios), and Vitest domain unit tests (24 tests).

## What Was Verified and How
- Dependency peer compatibility checked directly against the npm registry (`npm view`).
- All database, auth, domain, MCP, and red-team behaviors verified via real commands (`npm run typecheck`, `npm run lint`, `npm test`, live HTTP calls, live MCP SDK client calls, and `npm run redteam`).

## What Was Deliberately NOT Done by AI / Still Requires Human Input
- **Real contest dataset (`data/`)**: Must be downloaded by the human owner from the contest dashboard (behind login). No fake dataset was placed in `data/` or misrepresented as real.
- **LLM API keys (`GEMINI_API_KEY`, `GROQ_API_KEY`)**: Not present in the environment; must be added locally to `.env.local` for live Genie agent and eval runs.
- **Hosting / Deployment**: Deliberately deferred per instructions.
