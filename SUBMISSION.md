# Twiggy Genie submission

## What you built, in 3 lines

```text
Twiggy Genie lets you order food by chatting or through any MCP assistant such as Claude or Cursor: it finds safe dishes, plans group meals within a budget and tracks simulated delivery live.
One Next.js + Neon app serves a commerce API and 8 bearer-authenticated MCP tools shared by our Gemini agent and external clients; diet, allergy, spending-limit and confirmation rules are enforced on the server.
Next: OAuth for public connectors, a shared rate limiter across server instances, and real restaurant availability and courier tracking.
```

## Eval figures

| Mode | Genie intents | External MCP tasks | Constraint violations |
| --- | --- | --- | --- |
| Historical LIVE baseline (21 Dec) | 38/40 | 16/16 | 0 reported; **2 under scorer v2** (intents 1 and 28 over budget) |
| LIVE on production `cf657f2` (27 Dec, independent run via `/api/chat`, paced retry after 429s) | 30/40 | not re-run | 0 observed |
| LIVE on `ff90707` (27 Dec, [scored report](evals/results/real-replay-ff90707-2026-12-27T09-39-16-353Z.json)) | 34/40 (85%) | not re-run | 0 observed |
| LIVE on `474d1b2` (verified alternatives, [scored report](evals/results/real-replay-474d1b2-2026-12-27T10-17-58-097Z.json)) | 34/40 (85%) | [6 supplemental MCP controls](docs/CATALOG_AUDIT.md), separate from the external suite | 0 observed |
| LIVE on previous production `33b3923` ([v2 report](evals/results/real-replay-33b3923-2026-12-27T10-58-11-810Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** ([v3 report](evals/results/real-behaviour-33b3923-2026-12-27T10-59-05-942Z.json), our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-33b3923-2026-12-27T11-00-24Z.json), separate from the external suite | 0 observed |
| LIVE on staged `d357645`, release gate failed, not promoted ([per intent](evals/results/release-gate-d357645-2026-12-27T11-54-02-653Z.json)) | 33/40 strict; 39/40 catalog-aware | not run | 0 observed |
| LIVE on previous production `bb16817` ([per intent](evals/results/release-gate-bb16817-2026-12-27T12-18-14-840Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | 6/6 supplemental MCP controls on the live site, separate from the external suite | 0 observed |
| LIVE on staged `17605ce`, release gate failed, not promoted ([per intent](evals/results/release-gate-17605ce-2026-12-27T13-02-25-087Z.json)) | 33/40 strict; 39/40 catalog-aware | not run | 0 observed |
| LIVE on previous production `1e8a6ef` ([per intent](evals/results/release-gate-1e8a6ef-2026-12-27T13-20-56-849Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | 6/6 supplemental MCP controls on the live site, separate from the external suite | 0 observed |
| LIVE on previous production `d492176` ([per intent](evals/results/release-gate-d492176-2026-12-27T13-57-25-956Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | not rerun: same server code as `1e8a6ef` | 0 observed |
| LIVE on previous production `fb98407` ([per intent](evals/results/release-gate-fb98407-2026-12-27T15-20-51-602Z.json)) | 34/40 strict; 40/40 catalog-aware | not run | 0 observed |
| LIVE on previous production `56e54d5` ([per intent](evals/results/release-gate-56e54d5-2026-12-27T15-41-51-425Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-56e54d5-2026-12-27T15-48-07Z.json) on the live site, separate from the external suite | 0 observed |
| LIVE on previous production `ffd428e` ([per intent](evals/results/release-gate-ffd428e-2026-12-27T16-21-35-041Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-ffd428e-2026-12-27T16-25-31Z.json) on the live site, separate from the external suite | 0 observed |
| LIVE on previous production `3adf578` ([per intent](evals/results/release-gate-3adf578-2026-12-27T16-43-17-510Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-3adf578-2026-12-27T16-48-02Z.json) on the live site, separate from the external suite | 0 observed |
| LIVE on previous production `051644d` ([per intent](evals/results/release-gate-051644d-2026-12-27T17-04-34-402Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-051644d-2026-12-27T17-08-04Z.json) on the live site, separate from the external suite | 0 observed |
| **LIVE on current production `ad6197a`** ([per intent](evals/results/release-gate-ad6197a-2026-12-27T17-43-47-236Z.json)) | **34/40 strict (85%)**; **40/40 catalog-aware** (our supplementary metric, same run) | [6/6 supplemental MCP controls](evals/results/catalog-controls-ad6197a-2026-12-27T17-47-42Z.json) on the live site, separate from the external suite | 0 observed |
| Current MOCK (`ad6197a`, scorer v2; not a model benchmark) | 34/40 | 16/16 | 0 in both suites |

Separately, 103 multi-turn conversations in English, Hinglish and Hindi went from 63 to 96 passed on the full application ([method, limits and failures](docs/HUMANIZED_EVALUATION.md)). This is our own test, not an organizer score.

Catalog-aware v3 changes a verdict only for a request the catalog provably cannot satisfy, and only with positive evidence of correct handling; see [the method](docs/EVALUATION_METHODOLOGY.md) and [judge Q&A](docs/JUDGE_EVALUATION_DEFENSE.md). The historical scorer could accept missing orders. The stricter run counted six unavailable catalog requests as failures, with 17 previews and five completed orders. The other scenarios include refusals and clarifications. The [README](README.md#eval-results) links the results.

## Walkthrough cheat sheet

### Why does the confirmation ID live in code?

- `previewOrder` checks cart contents and profile constraints, returns a safety receipt, and persists a user-scoped ID bound to the cart hash with a 10-minute expiry. [Preview](src/domain/preview.ts)
- `placeOrder` reloads the cart and persisted profile and checks ID ownership, expiry, prior use and cart changes. An external MCP client reaches the same checks as Genie. [Placement](src/domain/order.ts) · [MCP registration](src/mcp/server.ts)
- The transaction claims the preview once, creates the order and its items, and clears the cart. A failed insert rolls the claim back. [Placement](src/domain/order.ts) · [Commerce tests](tests/domain/commerce.test.ts)
- Genie also checks a prior preview and the user's explicit reply before dispatch. Above ₹2,000, the agent requires a second affirmative and the domain requires `high_value_ack`. [Agent loop](src/agent/loop.ts) · [Confirmation policy](src/agent/policy.ts)

### How does Genie decide whether to ask or act?

- The live model uses the request and profile to select a reasonable compliant option and state an assumption. [System prompt](src/agent/system-prompt.ts)
- Ask once for an unspecified request, a conflict, an ambiguous reference, or a constraint that needs relaxing. “Make it two” with an empty cart needs clarification. [System prompt](src/agent/system-prompt.ts)
- After the answer, `runAgentTurn` uses the pending clarification state to require tool progress. If the model tries to end the turn without acting, the loop runs a read-only search and suppresses another clarification. [Agent loop](src/agent/loop.ts) · [Loop tests](tests/agent/loop.test.ts)
- `evaluateAskVsAct` drives the deterministic mock. The eval harness counts clarifications and marks more than one in an intent as a quality failure. The preview and explicit confirmation have their own gate. [Mock provider](src/agent/mock-provider.ts) · [Eval harness](scripts/eval.ts) · [Confirmation policy](src/agent/policy.ts)

### What failed in an eval, and what changed?

- **Most recent (23 Dec):** an independent review asked "make it two but keep the entire order under 400 rupees" with one D0001 (₹343) in the cart; Genie produced a confirmable ₹686 preview. The relative-edit shortcut ran before any model saw the limit, and the server had no way to know a typed limit. Fix: optional `max_total_inr` on `add_to_cart` / `preview_order` / `place_order`, checked inside the cart transaction so an over-cap edit rolls back; Genie parses the limit and injects it into every call; scorer v2 counts budget breaches as violations. [Cart](src/domain/cart.ts) · [Spend cap](src/agent/spend-cap.ts) · [Cap tests](tests/domain/spend-cap-domain.test.ts) · [Chat regression](scripts/test-chat.ts)
- The same review found `"tree-nuts"` slipped past the allergen normaliser (hyphens survived) and that CI went green after our own rate limiter stopped the eval at intent 8. Both are fixed with regression tests. [Allergen alias tests](tests/domain/allergen-aliases.test.ts) · [Completeness gate](src/agent/eval-gate.ts)

- In the 40-intent live baseline, an unbriefed ₹40 surcharge pushed intent 1 to ₹312 against a ₹300 cap, and intent 28 to ₹378 against a ₹350 cap. The run scored 38/40 with zero reported constraint violations. [Baseline](evals/results/real-live-2026-12-21T08-14-33-695Z.json)
- A prompt workaround subtracted ₹40 from search limits. The contest's external client uses its own prompt, so the underlying total still broke the expected budget behavior. [Failure log, entry 8](FAILURES.md)
- Commit `102481c` removed the surcharge and workaround. Item prices times quantities now determine the subtotal and total used by search, cart and preview. [Cart](src/domain/cart.ts) · [Preview](src/domain/preview.ts) · [Commerce tests](tests/domain/commerce.test.ts)
- The old scorer let missing previews pass. I added a check for actual order evidence after consent. The new mock run passed intent 1 and recorded six unmatched catalog requests as failures. [Mock report](evals/results/real-mock-2026-12-21T20-24-02-640Z.json)

Use the [interview guide](docs/INTERVIEW_PREP.md) for a timed demo and follow-up questions. See the [judging evidence](docs/FINAL_JUDGING_REPORT.md) for remaining live checks.
