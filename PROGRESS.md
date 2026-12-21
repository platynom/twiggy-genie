# Progress Checkpoint (`PROGRESS.md`)

- **Project location**: `C:\Users\Admin\dev\twiggy-genie` (shortcut at `C:\Users\Admin\Documents\twiggy-genie.lnk`)
- **Why outside Documents**: `C:\Users\Admin\Documents` has `.tmp.driveupload` and active Google DriveFS sync.
- **GitHub remote**: pushed to `https://github.com/platynom/twiggy-genie` (public)
- **Real `data/` status**: **VERIFIED & COMMITTED** (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents across 6 cities; profiled in `docs/DATASET_PROFILE.md`, marked `VERIFIED` in `docs/DATASET_NOTES.md`).
- **LLM API status**: `GEMINI_API_KEY` present in `.env.local` (never committed), currently at Google AI Studio Free Tier 500 RPD cap (`Please retry in 21h1m58s` at last `check:llm`). `GEMINI_API_KEY_EVAL`, `GROQ_API_KEY`, and `GROQ_API_KEY_EVAL` are absent. Prod key is protected (no eval run burned against it).

## Completed Checklist

- [x] **Phases 1–10 + Real-Data Steps 0–9** (latest before post-review fixes: `6abb537`)
- [x] **FIX 1 — Removed invented ₹40 delivery fee (`total_inr = subtotal_inr`) + non-brief commerce rule audit** (`102481c`)
- [x] **FIX 2 — Separate `*_EVAL` keys, `NODE_ENV=production` mock lockout, Gemini → Groq → user message fallback, `--max-requests` / `--intents` eval guards, per-user `/api/chat` 20/min rate limit, multi-key `check:llm`** (`f65dcc2`)
- [x] **Housekeeping — CI `RATE_LIMIT_EVAL_TOKEN_PER_MIN=300` fix, committed `evals/results/*.json` summaries, README feature-table audit + Troubleshooting section, full local sweep (`58/58` tests, build, `test:mcp`, `redteam 25/25`, mock evals `16/16` & `40/40`)**

## Pending (Human / Next Session)
1. **Post-FIX-1 live `eval:external` (16 tasks) & 40-intent live `eval`**: Set `GEMINI_API_KEY_EVAL` (in a **different** Google Cloud project) or `GROQ_API_KEY` (or wait for the 500 RPD reset), then run `npm run eval:external -- --provider live --max-requests 150` and `npm run eval -- --provider live --max-requests 150`.
2. **Production hosting**: Deferred per instructions — deploy to Vercel + Neon following [ARCHITECTURE.md](ARCHITECTURE.md) § "Hosting Next Steps".

## How to Verify Locally
1. `npm run seed` (ensure dev server is stopped so PGlite is unlocked)
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
3. Start `npm run dev` with `ALLOW_TEST_TTL_OVERRIDE=true` and `RATE_LIMIT_EVAL_TOKEN_PER_MIN=300`, then run `npm run test:mcp`, `npm run redteam`, `npm run eval:external -- --provider mock`, `npm run eval -- --provider mock`.
