# Gemini capacity for Round 2

Plan for **170–300 Gemini generation attempts** for one complete, sequential evaluation on a healthy Gemini provider and **10–20 available attempts** for the demo including limited recovery. These are planning ranges. The first instrumented live run should replace them with measured counts.

## Evidence and calculation

| Run | Cases | MCP tool calls | Gemini evidence |
| --- | ---: | ---: | --- |
| [Archived organizer live](../evals/results/real-live-2026-12-21T08-14-33-695Z.json) | 40 | 140 | 492,898 input tokens, 11 outer retry events, no attempt counter |
| [Archived external live](../evals/results/external-live-2026-12-21T08-04-08-753Z.json) | 16 | 40 | 105,182 input tokens, 2 outer retry events, no attempt counter |
| [Current organizer mock archive](../evals/results/real-mock-2026-12-21T20-24-02-640Z.json) | 40 | 82 | Zero model requests |
| [Current external mock archive](../evals/results/external-mock-2026-12-21T20-23-49-978Z.json) | 16 | 32 | Zero model requests |

The organizer dataset has 40 first turns, seven conditional ordinary confirmation turns and one conditional high-value scenario with up to two follow-ups. The six clarification cases and eleven refusal-or-alternative cases are task expectations and can overlap other properties. The original Genie loop used one model generation for each dispatched tool, and could make one final generation per turn that produced text or triggered a blocked checkout. That gives roughly **140–189 successful generations**, from 140 observed tools plus zero to 49 terminal generations. Adding the 11 logged outer retries gives **151–200 observed-layer attempts** for the old organizer run.

The old external loop ended on its first answer without a tool or at eight iterations. All sixteen archived tasks used fewer than eight tools, so the loop implies **40 + 16 = 56 successful generations** and **58 observed-layer attempts** after its two outer retries. Together, the reconstructed old range is **209–258 attempts at the application retry layer**. The old AI SDK could retry inside a generation, and a final provider failure could escape the outer counter. The range cannot recover exact provider traffic or the provider's quota accounting. The old scoring also accepted missing outcomes that the current scoring rejects. [Historical code at the report commit](https://github.com/platynom/twiggy-genie/tree/eed6d52)

For the **current** organizer runner, the mock's 82 tools include five deterministic placements. Seventeen previews terminate the current loop with a receipt, which saves the usual extra model reply after preview. A mock-like route would be roughly 77 potential tool-selection requests plus up to about 23 text endings. The live model may explore menus, take different actions or use more of its eight-step allowance. Budget **100–190 successful generations** for organizer intents and **50–80** for external tasks around the historical external anchor of 56. Allow roughly **20–30 additional attempts** for transient errors, yielding the combined **170–300** planning range. The result can be higher, especially with weak tool selection, or stop early under an exhausted project or run cap. If Groq handles some steps, only the Gemini lane counts toward Gemini traffic.

MCP registration, token minting, catalog seeding, HTTP reads, cart edits handled in code and SSE tracking are separate from model requests. MCP read retries are also separate. The new `model_usage` array records client-started generation attempts, successful responses, 429 rejections, other failures, retries within a decision, fallback attempts and returned tokens per provider/model. A client timeout can leave provider-side accounting uncertain. SDK retries are disabled so they do not hide extra generation attempts. A retry or fallback can spend a request even when no tool executes. A fallback attempt may also be a retry, so avoid adding those columns to the total.

## Demo budget

The [demo guide](INTERVIEW_PREP.md#four-minute-demo) starts with a constrained meal recommendation, then a named-dish request. Allow **3–6 successful generations per discovery pass**, covering search, optional menu, add, preview and a clarification or tool recovery. Two discovery passes are **6–12 successful generations**. Cart resize, removing one, a milder swap, explicit checkout or confirmation, the high-value repeat check, sidebar cancellation and SSE tracking are deterministic on the documented route. Reserve **10–20 generation attempts** for a short demo with limited recovery. Add another **6–12 successful generations plus retry headroom** for each full rehearsal. Local evaluation mocks and a manually driven MCP Inspector flow use **zero Gemini requests**. A single model tool probe adds one generation per tested model, plus a separate model metadata read.

## Quota and pacing

- The operator saw **500 RPD, 15 RPM, 250,000 input TPM** for both Flash-Lite rows on their project. I verified how the limits work in public documentation. The current project's remaining quota, actual capacity, and independent availability of the two rows require the project's dashboard and an authorized probe. Google applies limits per project, varies limits by model, resets RPD at midnight Pacific, and warns that listed capacity can vary. Multiple keys on one project share its quota. **1,100/day is arithmetic across rows and should never be used as a shared budget.** [Google rate limits](https://aistudio.google.com/docs/rate-limits) · [Project dashboard](https://aistudio.google.com/rate-limit)
- At 15 RPM the shortest steady spacing is four seconds. The eval runner defaults to **12 RPM per configured model** or one attempt every five seconds, including retries. A sequential 170–300-attempt run on one model has a pacing floor of about **14–25 minutes**, before slower model calls, tool round-trips, suite setup and cooldown. The production chat limit is an app-level per-user turn limit and has different units. Warm-instance cooldown is advisory across serverless instances. The provider still enforces project quotas.
- The archived input token total is 598,080. Dividing by the reconstructed 196–245 successful generations gives about **2,440–3,050 input tokens per success**. At 12 RPM, that is about **29k–37k average input TPM**. Large individual histories and traffic from elsewhere still matter. At 15 RPM, **16,667 input tokens per call on average** would reach 250k TPM. A 250k TPM limit is a separate ceiling, so lower the runner's RPM if dashboard peaks show pressure. The runner tracks reported usage and paces attempts. It does not claim precise preflight token accounting or quota coordination with other processes.
- At a genuinely available 500 RPD, a 300-attempt run and 20-attempt demo reserve nominally leave **180 requests before other usage**. Studio experiments, probes, other apps, parallel runners and another eval consume headroom when they share the same project and model. Inspect both Usage and Rate limits first. Run the two suites sequentially. Dedicated eval scope stays separate from production credentials. Key variable names alone cannot establish whether the credentials belong to independent projects.
- Both Gemini Flash-Lite models advertise function calling. The archive proves 3.5 worked previously with the tool path, while the latest known production browser check showed rate limiting. No current 3.1 inference, Groq availability, deployed model settings or fallback were tested with live credentials in this review. [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) · [Gemini 3.1 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite)

## Review and run after authorization

1. Check the eval project's available requests and input TPM, and the demo project's remaining capacity. Start with the configured `gemini-3.5-flash-lite`. Enable `GEMINI_FALLBACK_MODEL_EVAL=gemini-3.1-flash-lite` only if the model is available on the authorized project with independently usable capacity. Production can separately opt in with `GEMINI_FALLBACK_MODEL`. The alternate model uses the same scope's existing key. No automatic key rotation or new projects are needed. Groq remains an optional final provider using that scope's existing configuration.
2. To verify one route after approval, use `npm run check:llm -- --scope eval --model gemini-3.1-flash-lite` with the chosen model configured. This checks metadata and makes one tiny tool-calling generation for the selected Gemini route if it is available. Use `--scope prod` only for a separately authorized production-scoped probe. The checkout confirmation gate and commerce enforcement stay below routing.
3. If the measured headroom can cover the ceilings, try **230 organizer attempts and 90 external attempts**. These are independent hard caps across providers per process, before each send, including any retry. A healthy run usually uses less. The 150-request README example with `--intents 1-25` is a partial-run example. Keep `EVAL_MODEL_RPM=12` or reduce it to leave project capacity for other usage.

```powershell
npm run eval -- --provider live --max-requests 230
npm run eval:external -- --provider live --max-requests 90
```

Set `APP_BASE_URL` deliberately to the authorized Twiggy target. Both scripts run simulated commerce tasks. On cap or provider failure they save completed rows and a stop reason. Model totals include the attempted work on the interrupted case. Compare actual numbers by model with the dashboard before budgeting a rerun. In production, model calls have a 10s per-attempt timeout, a shared 36s generation deadline and up to ten attempts per turn. The MCP transport also has a 48s turn deadline, within the route's 60s hosting budget. A confirmed daily rejection opens a cooldown instead of retrying against the same route. Evaluations allow one bounded retry round after a short 429 when no route can serve the decision immediately. Production does not sleep on quota failures.

## Submission review verification

The existing public release at `4c8012e` reported 120 restaurants and 3,000 dishes on Neon. A single harmless prompt through the public demo login received the expected Gemini text in 1,129 ms with zero MCP tool calls. That checks the deployed primary's availability at that moment. The proposed fallback was exercised with mocked providers, including a primary quota rejection followed by an alternate model attempting checkout without approval. The confirmation gate blocked the attempt before MCP dispatch. Live fallback verification awaits an approved credential environment for the chosen route. *(Historical, 23 Dec.)* Since then, production moved to `cf657f2`, and an independent 40-intent live run there scored 30/40 after pacing; its first pass hit 4 × HTTP 429 on this key's per-minute limit. See the README's live results table.

## Model routing and demo qualification

`LLM_MODEL_ROUTES` and `LLM_MODEL_ROUTES_EVAL` accept separate ordered lists of `provider:model` entries. A nonempty list replaces the legacy single-model configuration for that scope. Routes with missing scoped credentials are skipped, exact duplicates collapse, and invalid entries fail closed. The blank-list default keeps primary and optional alternate Gemini, then Groq. Groq defaults to GPT-OSS 120B because the provider retired the previous Llama 3.3 model.

| Candidate | Role |
| --- | --- |
| `gemini:gemini-3.5-flash-lite` | Existing Gemini primary and first choice for the demo |
| `gemini:gemini-3.1-flash-lite` | Lightweight alternate where the project has usable capacity |
| `gemini:gemini-3.6-flash` | Optional stronger model if access, cost, latency and tool calling check out |
| `gemini:gemini-3.8-flash` | Optional stronger model under the same conditions |
| `groq:openai/gpt-oss-20b` | Lightweight alternate on Groq |
| `groq:openai/gpt-oss-120b` | General alternate and Groq's recommended replacement for Llama 3.3 |

[Google model documentation](https://aistudio.google.com/docs/models) · [Groq tool calling](https://console.groq.com/docs/tool-use/local-tool-calling) · [Groq retirements](https://console.groq.com/docs/deprecations)

Start the presentation with a short list of routes that have each passed a live tool probe and have budget. Keep the remaining candidates available to configure when they add usable capacity. Production still has a ten-attempt turn cap and a 36-second generation deadline, so a slow chain may end before it reaches its last route. Different model names do not guarantee independent capacity.

The SDK smoke tests cover all six candidate IDs with simulated provider responses. The loopback test additionally sends quota errors from five routes and verifies that the final route can search, add a dish and produce a preview through real MCP. Checkout then needs explicit consent and uses the normal tracking and cancellation tools. The tests do not establish live project access or model judgment. Reports flag any models excluded from the cost estimate in `unpriced_models`.

Run the ordered-route smoke with a seeded loopback-only PGlite development server:

```powershell
$env:TWIGGY_ROUTE_SMOKE_URL = 'http://127.0.0.1:3026'
npm test -- tests/agent/model-route-smoke.test.ts
```

For live qualification after approval, test each candidate you intend to enable using `npm run check:llm -- --scope prod --model <model-id>` in the approved credential environment. The probe checks exactly the selected model and sends at most one generation for that route. Verify one browser recommendation using the intended demo configuration before relying on it. If live capacity drops at presentation time, run the existing MCP Inspector backup in [the walkthrough](INTERVIEW_PREP.md#four-minute-demo).
