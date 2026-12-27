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
