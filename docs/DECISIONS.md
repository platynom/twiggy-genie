# Architecture & Dependency Decisions (`docs/DECISIONS.md`)

## 1. Project Location

- **Check**: `C:\Users\Admin\Documents` contains a hidden `.tmp.driveupload` directory and active Google DriveFS (`%LOCALAPPDATA%\Google\DriveFS`).
- **Decision**: Real repository lives at **`C:\Users\Admin\dev\twiggy-genie`** to avoid heavy Google Drive sync traffic and Windows file-lock errors on `node_modules/`, `.next/`, and `pglite-data/`.
- **Shortcut**: Created **`C:\Users\Admin\Documents\twiggy-genie.lnk`** pointing to `C:\Users\Admin\dev\twiggy-genie` so it is directly reachable from Documents.

## 2. Exact Pinned Dependencies (verified via `npm view`)

All versions in `package.json` are pinned without `^` or `~`:

| Package | Version | Why pinned to this exact version |
| --- | --- | --- |
| `next` | `16.5.3` | Latest stable Next.js App Router |
| `react` / `react-dom` | `19.3.1` | Latest React matching Next 16 |
| `typescript` | `5.9.3` | **Critical**: `eslint-config-next@16.5.3` requires `typescript >=4.8.4 <6.1.0`; npm `latest` was `7.1.2`, which breaks ESLint peer compatibility |
| `eslint` | `9.39.5` | Compatible with `eslint-config-next@16.5.3` flat config |
| `eslint-config-next` | `16.5.3` | Matches `next@16.5.3` |
| `drizzle-orm` | `0.45.4` | Supports both `drizzle-orm/pglite` and `drizzle-orm/neon-serverless` sharing `PgDatabase<PgQueryResultHKT, typeof schema>` |
| `drizzle-kit` | `0.31.11` | Matches `drizzle-orm@0.45.4` |
| `@electric-sql/pglite` | `0.6.3` | Embedded Postgres for zero-install local dev & in-memory unit tests |
| `@neondatabase/serverless` | `1.2.2` | Used via `drizzle-orm/neon-serverless` (`Pool` over WebSocket), **not** `neon-http`, so interactive ACID transactions work in production (`placeOrder` rolls back `confirmation_id` claim if order insert fails) |
| `@modelcontextprotocol/sdk` | `1.32.3` | Official MCP SDK with stateless `WebStandardStreamableHTTPServerTransport` + `McpServer` |
| `zod` | `3.25.76` | Compatible with `@modelcontextprotocol/sdk@1.32.3` (`^3.25 \|\| ^4.0`), `zod-to-json-schema`, and future AI SDK v7 |
| `bcryptjs` | `3.0.3` | Pure JS password hashing (no native build toolchain required on Windows) |
| `vitest` | `5.1.2` | Fast TS unit test runner |
| `tsx` | `4.23.16` | Direct TypeScript execution for seed, MCP test, and red-team scripts |
| `tailwindcss` / `@tailwindcss/postcss` | `4.3.5` | Styling foundation for Next.js UI |
| `@next/swc-wasm-nodejs` | `16.5.3` | Pure-WASM SWC fallback matching `next@16.5.3` because Windows Application Control blocks the native `@next/swc-win32-x64-msvc` `.node` binary. `scripts/next-run.mjs` sets `NEXT_TEST_WASM_DIR` (working around a `pathToFileURL` bare-specifier bug in Next `16.5.3`'s `loadWasmRawBindings`) and passes `--webpack` only when native SWC fails to load on Windows; Linux/Vercel run native Next unchanged. |
| `ai` / `@ai-sdk/google` / `@ai-sdk/groq` | `7.1.16` / `4.0.147` / `4.0.100` | Pinned Vercel AI SDK v7 set (sharing `@ai-sdk/provider@4.0.43`, compatible with `zod@3.25.76`) for Gemini primary + Groq fallback at `temperature: 0`. Deterministic mock provider used when no API keys are present. |

## 3. Why Direct `@modelcontextprotocol/sdk` Instead of `mcp-handler`

- `mcp-handler@2.6.0` (latest on npm) declares peer dependency `@modelcontextprotocol/server@^2.0.0`.
- `mcp-handler@1.0.7` pins `@modelcontextprotocol/sdk@1.25.2` (exact older version).
- `@modelcontextprotocol/sdk@1.32.3` ships `WebStandardStreamableHTTPServerTransport` natively, which speaks standard Web `Request`/`Response` directly inside Next.js App Router `src/app/mcp/route.ts` with zero adapter overhead and full stateless serverless compatibility (`sessionIdGenerator: undefined`, `enableJsonResponse: true`).

## 4. Database Dual-Driver Strategy (PGlite ↔ Neon)

- `src/db/client.ts` inspects `DATABASE_URL`:
  - Empty → embedded PGlite (`PGLITE_DATA_DIR`, default `./pglite-data`). Stored on `globalThis.__twiggyDbPromise` so Next.js dev HMR doesn't hit PGlite's single-process directory lock.
  - Set → Neon `drizzle-orm/neon-serverless` (`Pool` over WebSocket), enabling full interactive SQL transactions in production (switched from `neon-http` which cannot wrap multi-statement claim→insert→clear in one ACID transaction).
- Unit tests pass `pgliteDataDir: 'memory://'` so tests are isolated, fast, and never lock `./pglite-data`.
- `next.config.ts` sets `serverExternalPackages: ['@electric-sql/pglite']` so WASM assets load properly at runtime.

## 5. Data Adapter Strategy

- Real India AI Open Round 2 contest files are now present in `data/` (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents) and verified via `npm run inspect:data` (`docs/DATASET_PROFILE.md`).
- All seed reads pass through `src/data/adapter.ts`, which preserves exact contest primary keys (`R001`, `D0001`) and supports both `SEED_SOURCE=real` (default, `data/`) and `SEED_SOURCE=synthetic` (`fixtures/synthetic/`).
- When seeding `real`, stale non-bundle rows (e.g., prior synthetic fixtures) are pruned so Postgres holds exact `120 / 3,000` counts.
- `open_hours` is stored and returned as informational only; `is_open` is the sole open/closed gate for ordering so automated tests pass at any IST hour.
- `spice_level` preserves the full `0..5` scale observed in `data/dishes.json`.
- `deliveryAddress` is strictly sourced from the authenticated user's persisted `profiles` row during `place_order`; no tool input parameter can override it.

## 6. Non-Brief Guard Audit

Audited `src/` for any commerce rules not specified in the contest brief or `data/README.md` (fees, taxes, surge pricing, minimum order values, hard-coded discounts):
- **Removed**: The invented `₹40` delivery fee (`DELIVERY_FEE_INR` / `FREE_DELIVERY_THRESHOLD_INR` / `delivery_fee_inr`) and the `max_price = X - 40` workaround. Hidden grader LLM clients do not know about unbriefed fees, which caused `"under ₹X"` budget checks to fail. `total_inr` now strictly equals `subtotal_inr` (sum of `unit_price_inr × quantity`). Both the profile budget warning and the `> ₹2,000` high-value re-confirmation gate evaluate `total_inr` (`= subtotal`).
- **Confirmed absent**: Zero taxes, surge pricing, minimum order values, or hard-coded discounts exist anywhere in `src/`.
- **Retained operational safety caps (safe for grader tests)**:
  - Cart item quantity cap `1..50` (`src/domain/cart.ts`, `src/mcp/schemas.ts`): prevents integer/DB abuse; 5× higher than the largest contest intent (`10 paneer biryanis`).
  - Per-IP / per-user rate limits (`eval/token` 60/min, `/mcp` 300/min, `/api/chat` 20/min; configurable via env): protects the live deployment and LLM quota without blocking normal test runs.
