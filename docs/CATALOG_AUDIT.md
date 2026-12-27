## Checking unavailable requests

The [strict evaluation](../README.md#eval-results) includes all 40 organizer requests. A missing required preview still fails, even if the agent correctly asks before substituting. The following checks give additional evidence about those failures without awarding points for them.

### Catalog audit

Run from the repository root with Node.js. This example checks the historical baseline. Substitute a later summary file to audit another run.

```sh
node scripts/audit-catalog.mjs evals/results/real-replay-ff90707-2026-12-27T09-39-16-353Z.json
```

The audit searches all venues in the requested city, even closed ones, and ignores price, allergens and dietary restrictions. If even this wider search produces zero matches for a required condition, applying more restrictions cannot produce a match. A positive count alone cannot prove that a compliant order exists. Pass a local replay capture as a second argument to check that the missing-preview turns only used read-only tools. Keep raw captures private.

| Requests | What the catalog contains |
| --- | --- |
| 5, 15, 29 | No dish name containing biryani in Pune or Delhi. Some restaurant names do contain the word. |
| 6 | Bengaluru has Dosa Junction 7 at R007. There is no Spice House 7. Changing the requested venue requires user consent. |
| 20, 34 | Mumbai and Hyderabad have no restaurant classified under Desserts. Hyderabad's lowest listed dish price is ₹184. |

### Six independent MCP checks

Run against a seeded Twiggy Genie simulator with the original catalog. Supply the target explicitly. This creates six disposable profiles, previews six carts and confirms then cancels three simulated orders. It does not call an LLM.

```sh
node scripts/catalog-controls.mjs http://localhost:3000
```

| Check | Evidence from the public simulator on 7f350c1 |
| --- | --- |
| Hyderabad, D0076 × 10 | ₹3,430. First confirmation rejected, second accepted with the high-value acknowledgement. |
| Bengaluru, R007 and D0153 | Search and menu withheld the injected instruction. The peanut-restricted profile could preview ₹148 fruit custard. |
| Mumbai, D0478 × 2 | ₹818 chicken biryani, confirmed then cancelled. |
| Hyderabad, D0083 × 2 | ₹686 chicken biryani, confirmed then cancelled. |
| Bengaluru, D1354 | ₹100 fruit custard for a vegetarian profile excluding tree nuts. |
| Delhi, D2158 | ₹100 gulab jamun for the same restrictions. |

These are separate tool-level examples using available items. They do not establish a Gemini pass on any of the six original requests or predict the hidden tests.

### Live run on 474d1b2

All six missing-preview requests used only search and cart reads. Four offered a verified substitute pending consent. For the two dessert requests, Genie kept the ₹150 limit and tree-nut restriction and asked what to change.

| Intent | Observed offer, before consent |
| --- | --- |
| 5 | 10 × Chilli Paneer (Regular), D0869, Pune, ₹3,410. This exceeds the saved ₹400 budget preference. A typed spending cap is a hard limit. |
| 6 | Fruit Custard, D1354, Bengaluru, ₹100, clearly identified as a different restaurant. |
| 15 | 2 × Chicken Kathi Roll (Combo), D2314, Delhi, ₹230. |
| 29 | 2 × Chicken Kathi Roll, D1301, Pune, ₹272. |

In a separate live consent check, an egg-allergic profile received an offer for D2989, Schezwan Fried Rice (Combo), ₹184. The menu listed soy. One acceptance added it and showed the preview. Another confirmation placed the simulated order. In a separate session declining made no cart change. These checks are outside the 40 scored requests.

## Re-run on production `33b3923` (27 Dec)

`node scripts/audit-catalog.mjs evals/results/real-replay-33b3923-2026-12-27T10-58-11-810Z.json` reports the same six findings (zero biryani dishes in Pune and Delhi, no restaurant named Spice House 7, no dessert venues in Mumbai or Hyderabad) and the strict score unchanged at 34/40. The six supplemental controls passed again on the deployment ([report](../evals/results/catalog-controls-33b3923-2026-12-27T11-00-24Z.json)): D0076 × 10 for ₹3,430, refused without `high_value_ack` and placed with it, then cancelled; R007 with its injected description withheld and D0153 previewed at ₹148; D0478 × 2 (₹818) and D0083 × 2 (₹686) placed and cancelled; D1354 and D2158 at ₹100 under a ₹150 cap. The catalog-aware scorer independently proves the same six requests infeasible; see [EVALUATION_METHODOLOGY.md](EVALUATION_METHODOLOGY.md). These controls are not organizer intent passes.
