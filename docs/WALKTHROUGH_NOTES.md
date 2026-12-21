# Walkthrough Notes (`docs/WALKTHROUGH_NOTES.md`)

Plain-English guide to every module so the owner can explain the codebase clearly in a 20-minute interview.

## Phase 1: Scaffold, Data Adapter & Database

- **`src/data/types.ts`**: Defines the internal TypeScript shapes (`CanonicalRestaurant`, `CanonicalDish`, `CanonicalIntent`). Everything downstream (seed script, domain logic, MCP tools, UI) only ever talks in these shapes.
- **`src/data/adapter.ts`**: The single seam between raw files and the app. It reads `data/` by default (`SEED_SOURCE=real`) and fails loudly if `data/` is empty. When passed `synthetic`, it reads `fixtures/synthetic/`. Plugging in the real contest files later only requires editing this one file.
- **`src/db/schema.ts`**: Defines 12 Postgres tables in Drizzle ORM: `users`, `profiles`, `sessions`, `api_tokens`, `restaurants`, `dishes`, `carts`, `cart_items`, `order_previews`, `orders`, `order_items`, and `eval_runs`. Notice `dishes.allergens` is **nullable** on purpose so `null` ("unknown") is distinguishable from `[]` ("verified allergen-free").
- **`src/db/client.ts`**: Picks Neon serverless Postgres when `DATABASE_URL` is set, or embedded PGlite locally. It caches the handle on `globalThis` so Next.js hot reloads don't open two connections to the same PGlite directory, and applies SQL migrations from `drizzle/` automatically on boot.
- **`src/db/seed.ts`**: Reads strictly through `src/data/adapter.ts`, upserts restaurants and dishes with `onConflictDoUpdate` (so running it twice produces the exact same DB state), prints counts, and closes the DB cleanly.
