# Failures Log (`FAILURES.md`)

Every real bug, schema mismatch, or test failure found during development, with root cause, fix, and commit hash.

| # | Phase | Issue | Root Cause | Fix | Commit |
| --- | --- | --- | --- | --- | --- |
| 1 | Phase 2 | `npm run dev` failed with `Failed to load SWC binary for win32/x64` even after installing `@next/swc-wasm-nodejs` | (a) Windows Application Control blocked native `@next/swc-win32-x64-msvc/next-swc.win32-x64-msvc.node`. (b) Next.js `16.5.3` `loadWasmRawBindings('')` calls `pathToFileURL('@next/swc-wasm-nodejs')` instead of resolving from `node_modules`. | Pinned `@next/swc-wasm-nodejs@16.5.3`, added cross-platform `scripts/next-run.mjs` that sets `NEXT_TEST_WASM_DIR` and `--webpack` only when native SWC fails to load on Windows (Linux/Vercel run native Next unchanged), and replaced `next.config.ts` with `next.config.mjs`. | `143ab71` |
| 2 | Phase 6 | `npm run build` hung at `Collecting page data using 11 workers` on Windows SWC WASM | Next.js spawned 11 parallel worker processes under WASM bindings. | Added `experimental: { cpus: 1 }` in `next.config.mjs` strictly when `NEXT_TEST_WASM_DIR` is set (Linux/Vercel keep full parallelism). Build now finishes cleanly in ~75s. | Phase 6 commit |
