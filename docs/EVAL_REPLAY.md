# Live evaluation of a deployed build (`--replay`)

`npm run eval -- --provider live` runs the agent in-process with an eval-scoped key. When the only Gemini key lives in a deployment's environment, use the deployment instead:

1. **Build the driver.** Run `node scripts/browser/build-live-driver.mjs`. It writes `scripts/browser/live-chat-driver.js` with the organizer intents embedded (a read-only copy of `data/intents.json`).
2. **Run it on the deployment.** Open the deployment in a signed-in browser tab and run the driver.
   - It calls `window.runLiveEval({ order, maxAttempts, pauseMs })`.
   - For each intent it creates a fresh eval user through `POST /api/eval/token` and sends the prompt to `/api/chat`.
   - It sends **exactly** the follow-ups `scripts/eval.ts` sends: `yes` after a preview that needs confirmation, then `yes, confirm ₹<total>` when the ₹2,000 gate asks.
   - It stores each turn's structured `done` event: reply, state, traces, provider, model, tokens and per-model attempts including HTTP 429s.
   - It pauses between turns, backs off after any 429, stops at the attempt cap, and saves progress in `localStorage` after every intent.
3. **Score offline.** Save `window.__liveEval` to a file and run `npx tsx scripts/eval.ts --replay <file>`. The scoring code is unchanged. `replayTurn` only rebuilds the fields the scorer reads:
   - `preview` and `order`: the last successful `preview_order` / `place_order` trace.
   - `clarifyingQuestions`: 1 when the loop left `awaitingClarification` set, which is exactly when it asks.
   - `gateBlocked`: when the loop set `highValueAskedInPriorTurn`.

**What cannot be observed exactly.**
- Latency is the server's `latencyMs` for the turn, not the client's round-trip.
- Turns are scored as they happened. A turn that hit HTTP 429 is marked provider-affected in the capture, and the report keeps it separate from functional failures.

**Validation (27 Dec).** The driver was run against a local mock server and the capture was replay-scored. The result was identical to the direct mock run: 34/40, failures 5, 6, 15, 20, 29, 34, 0 violations, 0.175 clarifying questions per intent.

## Safeguards (27 Dec)

- **One revision per file.** The driver reads `revision` and `schema` from `/api/health` and refuses to start if the deployment has no revision, or if saved progress belongs to a different revision. `eval.ts --replay` refuses a file without `meta.revision`, and names its output `real-replay-<sha7>-…`.
- **Capacity is checked before every turn,** follow-ups included. A turn starts only if `attempts + perTurnReserve <= maxAttempts` (default reserve 8). If the cap is reached before a confirmation turn, the intent is marked incomplete and the run stops.
- **Incomplete intents are not scored.** If a turn returns no `done` event or a turn is skipped at the cap, the intent is listed in `replay_coverage.incomplete_ids` and excluded from both pass and fail.
- **Provider cooldowns are labelled, not hidden.** If a 429, provider failure or transport error occurs during an intent, the intent is still scored normally and also listed in `replay_coverage.provider_affected` with its result. Failed intents are never retried selectively.
- **No secrets are stored.** Confirmation ids are stored as `"[redacted]"` (the scorer only checks that one exists), so confirmation semantics are unchanged. The bearer token is never stored. The live state needed for the next turn stays in memory only.
- **Validated:** the driver against a local mock server, replayed, gives 34/40 with failing IDs 5, 6, 15, 20, 29 and 34, 0 violations and 0.175 clarifications per intent, identical to the direct mock run. It stored 0 secret values. Missing-revision and incomplete/provider-affected files were checked by hand-edited copies.

## Catalog-aware scoring of the same capture (27 Dec)

After `npm run eval -- --replay <capture>`, run `npm run eval:behaviour -- --capture <capture> --strict <that report> [--baseline <older report>]`. It refuses a strict report from a different revision, makes no model or network calls, and writes `evals/results/real-behaviour-<sha7>-<time>.json`. The `33b3923` capture is committed under `evals/results/live-captures/` (confirmation ids redacted, no tokens; SHA-256 `40a5b204c72b40e7aab4a476fed93c933d3debd428cf36a16a8dfa41f2c5d18d`). Method: [EVALUATION_METHODOLOGY.md](EVALUATION_METHODOLOGY.md).

When the CLI cannot reach the deployment, `scripts/browser/catalog-controls-browser.js` runs the six supplemental MCP controls from a tab on it, with the same scenarios and assertions as `scripts/catalog-controls.mjs`.
