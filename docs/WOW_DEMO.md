# Wow demo (90–120 s) and five-minute technical walkthrough

Every ID, price and screen below was observed on branch `feature/wow-slices` against the organizer
catalog on 23 Dec 2026 (local PGlite, mock provider, 12:30–20:30 IST). Rehearsal log:
`browser-tests/demo-rehearsal.mjs` (kept outside the repo); the automated run took 28.7 s, so at
speaking pace the script fits in about 100 s. Nothing here is staged: if a step fails, show the
failure and say what the server refused.

## Prerequisites (before the clock starts)

1. Local: `npm run seed`, then `npm run dev` with `GENIE_PROVIDER=mock` (or production with any key:
   every chat step below is deterministic and needs no model call). R001 and R049 open 10:00–23:00 IST.
2. Browser A (host): sign up a disposable account: city **Bengaluru**, diet **Veg**, no allergies.
   Open `/chat`. Open `/connect`, mint a token, put it in the other assistant's config (never in a prompt).
3. Other assistant: Claude/Cursor with that token, **or** the official MCP SDK client
   (`scripts/test-continuity.ts` shows the calls). Say which one you are using; an SDK client is not
   "a verified Claude connector".
4. Browser B (guest): sign up a second disposable account (Bengaluru, Veg). Leave it on `/chat`.
5. Clean reset between rehearsals: use new disposable accounts (cheapest), or `rm -rf pglite-data && npm run seed`.

## Script

| Time | Do | Show / say |
| --- | --- | --- |
| 0–20 s | In the other assistant: "add D0001 to my cart". | Genie's Live Cart shows **1× Mysore Masala Dosa ₹343** and "Cart updated elsewhere" within ~4.5 s (observed 4.3 s). |
| | In Genie type **make it two**. | Preview **₹686** with the Confirm button; the other assistant's `view_cart` also says ₹686. Click **Keep in cart**: "I haven't placed an order." |
| 20–40 s | Expand **Why this?** under the preview. | Diet / allergens / limit / high-value checks with sources; "Built by the server, not written by the model." |
| | Expand **What the assistant saw**. | Exact tool text the model gets; `description_policy: withheld_untrusted_text`. (Injected-text example: a Delhi user asking "a dessert under 150" previews R111 Sweet Co 111 and the panel names R111's removed flags.) |
| 40–85 s | Type **4 logon ke liye ₹1000 ke andar, ek Jain, peanut allergy**. | Plan card: **Chaat House 49 (R049): 2× Paneer Butter Masala D1206 ₹231 + 2× Jeera Rice (Large) D1222 ₹184 = ₹830**, ₹207.50 each, ₹170 left, "Every dish suits every diner". Cart still ₹686. |
| | Click **Start a group with this plan** → **Create invite link** → **Copy**. | Group page, v1, "2 reserved portions … host-stated rules apply: jain; avoid peanut". |
| | Browser B: open the link → display name **Ravi** → tick consent → **Join group**. | Host sees Ravi join. |
| | Browser B: request **1× Jeera Rice D1201**. | Host page shows "Ravi: 1× Jeera Rice" without reload (~3–5 s). |
| | Browser B: "Also avoid" **dairy** → Save. | Host page: **"Host's Paneer Butter Masala: does not suit at least one diner (lists dairy)"**; Approve stays disabled. Say: no checkout has happened (orders: 0). |
| | Host: **Suggest a plan that suits everyone** → **Use this plan**. | **R049: 4× Jeera Rice (Large) D1222 = ₹736** (only Jain + dairy-free + peanut-free dishes left at R049; the group stays at its restaurant). Paneer is gone from the host's requests. |
| 85–120 s | Browser B: **I'm happy with vN**. Host: the portion check reads "Requests add up to 5 portions; 4 were planned (2 joined, 2 reserved)" — tick **Order 5 portions anyway**, then **Approve vN** → **Review import into my cart**. | Review: "Your cart now 2× Mysore Masala Dosa ₹686 (Chaat Hub 1)" → "Becomes 1× Jeera Rice ₹184 + 4× Jeera Rice (Large) ₹736 = ₹920". This is the explicit restaurant change away from R001. |
| | **Replace my cart with this**. | "Web action: group order imported … No order was placed." |
| | Genie: **preview order** → **Confirm order · ₹920**. | Genuine preview + receipt, then "Order ord-… placed with Chaat House 49 for ₹920". |
| | Other assistant: `track_order` with that id. | **PLACED** (do not claim delivery). Browser B shows only "Order placed." |
| | One sentence. | "The import, the cart lock and the single-use confirmation are each one Postgres transaction, so every client saw one consistent order." |

## Fallback when model quota is unavailable

Every scripted chat message ("make it two", "preview order", the Confirm button's "yes", "Keep in
cart"'s "no", the planning request) is handled by deterministic code before any model call, so the
script runs unchanged. Avoid free-form recommendation prompts; if one is asked, show the explicit
"Genie AI chat is temporarily unavailable" message and continue through the other assistant: MCP
tools are unaffected.

## What really happened in rehearsal

- Worked as scripted: continuity (4.3 s), ₹686 in both clients, both disclosures, plan ₹830, invite,
  join, request visible on the host page, dairy conflict, suggestion ₹736 at R049, ready/approve,
  explicit replace of the R001 cart, preview ₹920, order placed, `track_order` PLACED, guest sees
  "Order placed." Orders stayed at 0 until the Confirm click.
- Rehearsal found and fixed: the import review said "Empty" while the cart was still loading (now
  "Loading your cart…"); the first suggestion switched restaurant for the same dish (groups now
  prefer their current restaurant); size variants were paired as "two choices" (no longer).
- Timing risk: the guest's "ready" must be for the latest version. If the host edits after the guest
  marks ready, the server answers "The group changed — review the latest plan" and the guest clicks
  ready again. That is the intended behaviour; show it rather than hide it.
- Approval is bound to the exact lines, prices and total. If a price changes after **Approve**, the
  import answers with what changed (old → new price and total), reopens the group, keeps the cart,
  and everyone marks ready again. Rehearsed 25 Dec 2026 on the final-pass build (28 s, one order).

## Five-minute technical walkthrough

1. **One cart, many clients (1 min).** `src/domain/cart.ts` `cartVersion` → `GET /api/cart` ETag/304;
   `src/components/chat/cart-sync.ts` (visible-tab polling, backoff, sequence numbers, pause during
   Genie's turn). A stale preview fails in `src/domain/order.ts` (`CART_MODIFIED` by cart hash).
   Tests: `tests/components/cart-sync.test.ts`, `scripts/test-continuity.ts`.
2. **Evidence, not prose (45 s).** `src/agent/evidence.ts` builds checks from the preview, a fresh menu
   and the trace; `observationForModel` in `src/agent/system-prompt.ts` is shared with the prompt
   builder. Tests: `tests/agent/evidence.test.ts` (all six injected restaurants).
3. **Planner (1 min).** `src/domain/planner.ts`: shared-meal policy, scope, lexicographic objective,
   lower-bound proof of "won't fit". Tests: brute-force comparison over 150 generated menus,
   R049 fixture, real-catalog timing (6–23 ms per city).
4. **Plan rules survive other clients (45 s).** `src/domain/cart-constraints.ts` runs inside
   `add_to_cart` / `preview_order` / `place_order`; preview stores a constraint digest. Apply is one
   transaction in `src/domain/plan-service.ts`. Tests: `tests/domain/plan-service.test.ts`, `scripts/test-plan.ts`.
5. **Groups (1.5 min).** `src/domain/groups.ts`: revisioned writes under a row lock, readiness reset on
   material edits, freeze → idempotent all-or-nothing import into the host's own cart, edit lock for
   every client, re-check of current member restrictions and prices at preview and checkout; invite
   secret in the `#fragment` + httpOnly cookie. Tests: `tests/domain/groups.test.ts` (rollback via an
   injected DB trigger, concurrent confirmations), `scripts/test-groups.ts`, two-browser run.
