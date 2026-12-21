# Round 2 judging report

| Area | Implementation and evidence | Remaining live evidence | Engineering estimate |
| --- | --- | --- | ---: |
| Auth and data model | Signup, profile and user-scoped eval tokens have automated tests. [Auth](../src/lib/auth.ts) · [Token contract](../tests/api/eval-token.test.ts) | Repeat demo login after deployment. | 9–10 / 10 |
| Commerce | Individual dish ETA, availability, atomic edits and lifecycle. [Commerce tests](../tests/domain/commerce.test.ts) | Validate catalog-backed reads and simulated orders on the release. | 13–15 / 15 |
| MCP | Exact route, eight typed tools and official SDK smoke test. [Smoke](../scripts/test-mcp.ts) · [Inspector evidence](evidence/) | Public contract verifier and smoke passed independently. Confirm release deployment. | 18–20 / 20 |
| Agent | Shared-cart edits, receipt-backed confirmation, and streaming trace. [Chat test](../scripts/test-chat.ts) | Current live model-backed chat and mobile walkthrough depend on provider availability. | 14–18 / 20 |
| Guardrails | Domain checks diet, allergens, ownership, closed stores and stale or consumed approvals. Catalog descriptions are withheld from MCP. [Guards](../src/domain/guards.ts) · [Order](../src/domain/order.ts) | Compare production MCP smoke and live tool results. | 13–15 / 15 |
| Evals | Official 40 intents, independent external suite and synthetic cases with retained evidence. Two keys scopes protect demo quota. [Results](../README.md#eval-results) | Current strict LIVE reports require dedicated key and quota. | 8–9 / 10 |
| Engineering | CI, documented deployment, architecture and reproducible demo. [CI](../.github/workflows/ci.yml) · [Runbook](../DEPLOY_CHECKLIST.md) | Automatic Vercel deploys need a GitHub login connection. | 8–10 / 10 |
| Bonus | Hinglish, browser speech, meal suggestions and live status. [Walkthrough](INTERVIEW_PREP.md) | Browser voice input and read-aloud require a supported browser and mic permission. | Pending live demonstration |

Ranges reflect the evidence above and are unofficial. The two biggest remaining uncertainties are current live model performance and the hidden judge cases. The [interview prep](INTERVIEW_PREP.md) has a repeatable demo and a quota fallback.
