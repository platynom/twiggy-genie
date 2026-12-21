# Twiggy Genie walkthrough

## 30-second introduction

Twiggy Genie lets diners order from a chat interface or connect an assistant through MCP. I built the commerce services, exposed eight authenticated tools, and made Genie use the same tools as external clients. The catalog has 120 restaurants and 3,000 dishes. Before any simulated order, the server checks the diner's profile and cart, and Genie shows the price, ETA and safety receipt.

## 90-second architecture

An eval token or account session identifies the user. The Next.js APIs and the stateless Streamable HTTP MCP server call shared domain functions backed by Postgres. Local development uses PGlite and production uses Neon. The tools search the seeded catalog, keep each cart separate and advance simulated orders from their timestamps.

Genie chooses tools using the live model and streams results to the UI. Relative cart edits and the final confirmation exchange use explicit code paths. The preview binds a confirmation ID to the authenticated user, current cart and expiry. Checkout locks the user's profile row, validates the cart again, consumes the ID and creates the order in one transaction. Watch the tool trace during the demo to see the boundary between the conversation and commerce state. [Architecture](../ARCHITECTURE.md) · [Agent loop](../src/agent/loop.ts) · [Checkout](../src/domain/order.ts)

## The three likely opening questions

**Why does confirmation live in code?** A prompt can ask the model to get consent. The server still needs evidence that the caller used an unexpired preview for the same cart and user. Postgres gives us an atomic transaction that consumes the preview and saves the order. Genie also requires a separate confirmation turn and, above ₹2,000, confirmation of the quoted amount. [Preview](../src/domain/preview.ts) · [Placement](../src/domain/order.ts) · [Agent policy](../src/agent/policy.ts)

**When does Genie ask versus act?** A request with enough constraints can lead directly to search and a preview. An empty cart makes “make it two” ambiguous, so Genie asks which dish. After a clarification, the loop expects progress or reports that it found no match. A proposed substitute needs its own approval, followed by preview and checkout confirmation. [System prompt](../src/agent/system-prompt.ts) · [Cart edits](../src/agent/cart-edit.ts) · [Loop](../src/agent/loop.ts)

**What failed and changed?** The old evaluator could give credit when a requested order had no preview or confirmation result. I changed scoring to require the relevant tool evidence. The older percentages use different criteria. In the strict run, six prompts lack exact catalog matches. A safe alternative stays a separate outcome and gets its own test. [Failure log](../FAILURES.md) · [Evaluation](../scripts/eval.ts) · [Chat integration](../scripts/test-chat.ts)

## Follow-up questions

| Question | Answer and evidence |
| --- | --- |
| 1. Why use MCP? | A separate client can discover and invoke the same typed tools that Genie uses. [Registration](../src/mcp/server.ts) |
| 2. Why Streamable HTTP? | Assistants can connect remotely over one HTTP endpoint with a bearer token. [Route](../src/app/mcp/route.ts) |
| 3. Where does user identity come from? | Authentication resolves the session or bearer token to a database user. [Auth](../src/lib/auth.ts) |
| 4. How does the grader get a fresh account? | The eval route inserts a user, profile and token in a transaction. [Eval route](../src/app/api/eval/token/route.ts) |
| 5. How are diets checked? | Each dish has an explicit veg classification, plus Jain and egg metadata. Shared commerce checks compare it to the profile. [Guards](../src/domain/guards.ts) |
| 6. How do you treat missing allergen data? | A dish with unknown allergens is blocked for a user with declared allergies. [Guards](../src/domain/guards.ts) |
| 7. Why can a dish with egg still be meat? | Egg is also an allergen. The dish classification remains authoritative for meat. [Guards](../src/domain/guards.ts) |
| 8. What happens to restaurant instructions? | MCP withholds free-text descriptions and sanitizes display names. [Search](../src/domain/search.ts) · [Menu](../src/domain/menu.ts) |
| 9. Can text change the delivery address? | Checkout uses the persisted profile address. [Placement](../src/domain/order.ts) |
| 10. What if allergies change after preview? | The locked transaction reads the latest profile and revalidates the items. [Cart transaction](../src/domain/cart.ts) |
| 11. What stops duplicate orders? | A per-user row lock serializes writes, and a conditional update claims the preview once. [Placement](../src/domain/order.ts) |
| 12. What invalidates a preview? | Expiry, ownership, prior consumption and a changed cart are checked. [Placement](../src/domain/order.ts) |
| 13. Why two high-value checks? | Genie requires a second explicit turn. The shared commerce API also requires a high-value acknowledgement from MCP callers. [Policy](../src/agent/policy.ts) |
| 14. How do you compute ETA? | Estimate travel using haversine distance. Add the selected dish's prep time, or the slowest cart item at checkout. [ETA](../src/domain/eta.ts) |
| 15. How does opening status work? | The organizer's is_open field controls ordering. Displayed hours are informational. [ETA](../src/domain/eta.ts) |
| 16. How do swaps preserve cart lines? | The domain deletes the selected line and adds its replacement in the same transaction. [Cart](../src/domain/cart.ts) |
| 17. What if the cart belongs to another restaurant? | The domain requires explicit replacement and gives a structured recoverable error otherwise. [Cart](../src/domain/cart.ts) |
| 18. Does the profile budget block all orders above it? | It generates a warning. A hard cap stated in chat is an intent constraint. [Preview](../src/domain/preview.ts) |
| 19. How is status simulated? | The simulator maps elapsed time to stages. SSE provides updates to the client. [Simulator](../src/domain/simulator.ts) |
| 20. How does “my usual” work? | The preferences service aggregates past orders and rechecks current compliance. [Preferences](../src/domain/preferences.ts) |
| 21. Why Next.js and Drizzle? | One deployment hosts UI, HTTP and MCP. Drizzle preserves typed queries and shared transaction semantics. [Decisions](DECISIONS.md) |
| 22. How do you limit model cost? | Compact observations, cap tool steps, use deterministic cart and confirmation operations, and measure tokens. [Loop](../src/agent/loop.ts) |
| 23. What if the provider is unavailable? | The live provider path can fall back to a configured provider. External MCP stays available because commerce runs independently. [Providers](../src/agent/providers.ts) |
| 24. Why separate local and live evaluation? | The mock exercises tool orchestration reproducibly. Model-backed runs measure decision quality, provider latency and cost. [Reports](../README.md#eval-results) |
| 25. What would you build for a paid pilot? | Connect a partner's catalog and order webhook, add operational dashboards, and measure completed orders, time to completion and support escalations. Price against partner demand and observed per-order cost. |
| 26. What still needs work? | Production-provider resilience and current live scores need evidence. Commercial rollout also needs real restaurant availability, payments and delivery integration. [Judging report](FINAL_JUDGING_REPORT.md) |

## Four-minute demo

1. Open the public site and use the Bengaluru vegetarian demo profile. Show the peanut allergy and ₹500 default budget. [Test logins](../README.md#test-logins)
2. Ask for a spicy vegetarian recommendation under ₹300 within 30 minutes, without peanuts. Expand the search result in the tool trace. Point to the selected dish, item ETA and exact total before confirming.
3. On a fresh cart, ask for Mysore Masala Dosa from Chaat Hub 1. The official catalog lists D0001 at ₹343. Try “make it two,” then “actually remove one.” Check quantities in both the cart and preview.
4. With the ₹343 preview visible, say “haan, order kar do na.” Show the placed order and its status. Cancel promptly while the simulated order permits cancellation.
5. Open Connect and show how a judge can use the MCP Inspector with a scoped token. Revoke any temporary personal token after the demo.

If the live model hits quota, open MCP Inspector and use the same demo profile to call search, add D0001, preview, explicitly approve placement, track and cancel. Show the local mock chat with `GENIE_PROVIDER=mock` only if you label it as a deterministic demo. [Connection setup](../README.md#connecting-external-mcp-clients-to-mcp)
