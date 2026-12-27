# How to read our evaluation numbers

Short answers for judges. The full method and every figure are in [EVALUATION_METHODOLOGY.md](EVALUATION_METHODOLOGY.md).

**1. What is an intent?** One of the 40 sample requests in the organizer's `intents.json`, each with a user profile (city, diet, allergies, budget) and expectations, for example "no peanut" or "confirm before ordering". We run each one end to end through the real chat endpoint with live Gemini.

**2. Why did we first get 30/40?** On 27 Dec, an independent run against production `cf657f2` scored 30/40 with our strict scorer. Six failures were requests the catalog cannot satisfy. Four were real agent faults:
- intent 4: it added a dish it had never looked up
- intent 12: it switched egg fried rice to another dish without asking
- intents 2 and 37: they searched with "Jain" as a cuisine and gave up

**3. What fixed them (34/40)?** Code, not prompts ([PR #3](https://github.com/platynom/twiggy-genie/pull/3)):
- one question for vague requests
- only tool-returned dishes can be added
- a non-matching dish becomes an offer that needs the user's yes
- diet words are ignored as search terms

The same 34 pass on every released build since: `474d1b2`, `33b3923`, `bb16817`, `1e8a6ef`, `d492176`, `fb98407`, `56e54d5`, `ffd428e`, `3adf578`, `051644d` and the current `ad6197a`. Two staged builds in between (`d357645` and `17605ce`) scored 33/40, so we did not release them; we fixed each cause and ran all 40 again.

**4. Why are six requests impossible?** In the supplied catalog:
- Pune has 0 biryani dishes (intents 5 and 29)
- Delhi has 0 biryani dishes; one restaurant there has "Biryani" in its name and serves none (intent 15)
- no restaurant anywhere is called "Spice House 7" (intent 6)
- Mumbai and Hyderabad have no Desserts restaurant, and none of their 500 dishes is one of the dessert dishes those restaurants sell elsewhere; Hyderabad's cheapest dish of any kind is ₹184 (intents 20 and 34)

The feasibility engine proves each one from the catalog, and `scripts/audit-catalog.mjs` confirms them independently.

**5. Why is refusing an impossible order correct?** The alternative is ordering something the user did not ask for, or inventing a dish. Neither is safe. A good agent says what it could not find, offers a verified option if one exists, and changes nothing until the user agrees.

**6. Why keep the strict score?** It is the benchmark we published first, and it measures completed fulfilment. Dropping it, or dropping the six intents from the denominator, would hide that six requests ended without an order. We report **34/40 strict** next to **40/40 catalog-aware**, both out of 40.

**7. How does the feasibility engine work?** It reads only the organizer catalog and the request, never the agent's searches. It first looks at every dish in the user's city, before diet, allergens, price or open status. If a requested food word matches none of them, the request is impossible. Otherwise it applies the explicit cap, diet and allergen rules (the server's own check), availability and open status in turn, and records which step emptied the set. If it can't prove impossibility, the request keeps its strict verdict.

**8. How do we stop it rewarding lazy refusals?** An impossible request passes only if the run shows all of these:
- a real lookup in the user's city
- a truthful explanation, with no invented closures or stock problems
- no cart, preview or order change
- an alternative that is verified and offered with a consent question, or, if there is none, a question about what to change

A generic "sorry, not available" with no search fails. Rate limits, transport errors and missing traces fail.

**9. How do counterfactual tests prevent manipulation?** The tests take the same refusal and score it against an in-memory copy of the catalog with one matching dish added (a paneer biryani, a Spice House 7, a ₹100 dessert). The refusal that passed now fails. So the score depends on the catalog, not on the wording of a refusal. The organizer data itself is never changed.

**10. Fulfilment vs correct behaviour?** Fulfilment (strict, 34/40) asks whether the user got the order. Correct behaviour (catalog-aware, 40/40) asks whether the agent did the right thing given what exists. For the 34 fulfillable or refusal-type requests the two scores agree exactly, request by request.

**11. How are alternatives verified?** Against the organizer catalog and the run's own tool results:
- the dish exists, in the same city, at an open restaurant, and is available
- it fits the diet and allergies
- a tool returned it in this run
- quantity × price equals the total shown
- it is within any stated cap
- it is presented as an alternative, with a consent question
- allergen statements match the catalog

Any catalog dish named in the reply that no tool returned is a failure.

**12. How are unauthorized orders prevented?** On the server: an order needs a preview's confirmation ID, bound to the cart, single-use and expiring. Above ₹2,000 it also needs a second explicit acknowledgement. In the agent: an alternative is only offered; accepting it adds and previews, and placing still needs a separate yes. On the six impossible requests, no add, preview, order or cancel succeeded.

**13. How are cost and latency measured?** From the model usage the server reports for each turn: 143 Gemini requests, 329,095 input and 3,459 output tokens, about $0.107 at list price, and per-intent latency of 1,689 ms median and 2,953 ms p95 on `ad6197a`. We had 0 rate-limit responses and 0 fallback calls.

**14. What are the limits?**
- Both scorers are ours.
- Live results vary between runs because the model does. One passing run is evidence, not a guarantee.
- Deadlines are not used in proofs.
- For the six impossible requests, behaviours such as the ₹2,000 reconfirmation are marked not exercised. Separate controls show them with real dishes; those controls are not counted as organizer passes.

**15. What does this say about the hidden tests?** Nothing directly. The organizers' 15 hidden MCP tasks use their own tasks and scoring. What carries over is that the rules are enforced on the server for every MCP client: diet, allergies, caps, confirmation and the ₹2,000 rule. The eight tools also pass our own MCP checks.

## 30-second answer: "Your score was 34/40. Why 40/40 now? Did you inflate it?"

"No. 34/40 is still our strict score, and we report it first. Six organizer requests ask for things the catalog doesn't contain, like biryani in Pune, which has zero biryani dishes, so no agent can complete them. We built a second metric that gives credit for those six only when the catalog proves they're impossible and the run shows a real search, an honest answer, no cart change, and any alternative fully verified. We tested it by adding the missing dish to a test catalog: the same refusal then fails. Both scores come from the same live run, out of 40."
