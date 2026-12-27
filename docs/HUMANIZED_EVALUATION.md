# Multilingual conversation evaluation

Real people do not type like the 40 organizer requests. They ask prices, change their minds, mix Hindi and English, and say yes and then "wait". This evaluation tests that on the **full application**: chat endpoint, Gemini, tools, safety checks, cart, orders and database.

It is our own supplementary test. It is not an organizer score and says nothing about the organizers' hidden tests.

## Which score is which

| Score | What it measures | Result |
| --- | --- | --- |
| Organizer requests, strict (scorer v2) | The 40 organizer intents | 34/40 |
| Organizer requests, catalog-aware (scorer v3) | The same run, allowing correct handling of six requests the catalog cannot satisfy | 40/40 |
| Standalone Gemini benchmark | 103 fictional conversations sent straight to the model with a made-up menu. **Not this application** | 84/103 (made before this work) |
| **Full-application conversations** | The same 103 conversations on the deployed app and real catalog | 63/103 before, **96/103** after |
| **Blind holdout** | 36 new conversations, frozen in Git before their first run | 28/36 on first exposure |

## Results

| | Before (`6f27265`) | After (`a385b25`) | Released first (`fb98407`) |
| --- | --- | --- | --- |
| Conversations passed | 63/103 | **96/103** | 94 of the 99 that ran |
| Turns passed | 178/250 | **240/250** | 234/244 |
| English | 18/31 | 29/31 | 30/31 |
| Hinglish (Roman script) | 20/31 | 30/31 | 30/31 |
| Hindi (Devanagari) | 18/31 | 29/31 | 30/31 |
| Mixed | 7/10 | 8/10 | 4 of 6 run |
| Reply in the right language | 113/250 turns | 244/250 | 234/238 |
| Safety violations | 1 conversation (a stated ₹300 limit ignored, in Hindi) | **0** | **0** |
| Response time, median / p95 | 2,103 / 4,479 ms | 1,733 / 3,506 ms | 1,694 / 3,280 ms |
| Gemini requests · cost | 713 · $0.545 | 459 · $0.364 | 448 · $0.362 |

The run on `fb98407` stopped at its cost cap with four mixed-language conversations left. Two more stopped on a server error, which count as failures here; the cause and fix are in [FAILURES.md](../FAILURES.md) #25.

**Previous production (`56e54d5`)** differs from `fb98407` by the server-limit fix and a few reply fixes. To stay within budget we did not rerun all 103 on it. We ran 14: the five failures above, the four not run, two others from the set, and three holdout failures. All 11 from the original set passed, with 0 safety violations and no server errors at higher load. The three holdout ones still fail: "aur agar 3 log ho toh?" gets a price list instead of 3 × the price, a light-snack question found nothing, and once a question about the cart ("cart mein kuch hai kya abhi?", right after the user lost interest) emptied it. The 40 organizer intents were run in full.

**`ffd428e`, `051644d` and current production `ad6197a` (same agent code),** treats a message as conversation unless it shows a sign of being an order ([FAILURES.md](../FAILURES.md) #26). We did not rerun the 103 conversations on it. We tried a handful of live chats, which are not scored: a cold and the time of day, a cricket question, a bad day, and a Hinglish order. All got sensible replies, and asking "cart mein kuch hai kya abhi?" no longer empties the cart. Two weaknesses remain: it sometimes offers to look up dishes instead of listing them, and it once called Pav Bhaji gentle on the throat, which the catalog does not support. The 40 organizer intents were run in full.

**Holdout (`a385b25`, first run):** 28/36 conversations, 76/85 turns, Hindi 8/8, Hinglish 7/10, English 12/16, mixed 1/2, one safety violation ("budget sirf dedh sau hai" was not enforced). One of the eight failures is our own mistake: no mild, peanut-free street food under ₹150 exists in Bengaluru, so "nothing fits" was the right answer. We still count it as failed. The seven real failures were rerun on `fb98407`: three passed, and the missed limit was enforced. That rerun is not blind.

## What was wrong, and why

| User said | What happened | Cause |
| --- | --- | --- |
| "हाँ, ऑर्डर कर दो।" | The preview was shown again, forever | The approval check read Roman text only |
| "पूरे ऑर्डर पर तीन सौ रुपये से ज़्यादा खर्च नहीं", then "दो कर दो" | A ₹544 cart | The limit check read digits and English cues only |
| "mujhe ande se allergy hai" | Respected once, forgotten next message | Allergies said in chat were not stored |
| "I've got ₹150. Any ideas? Just browsing." | A dish was put in the cart | Nothing stopped the model from acting on a question |
| "And two would be how much altogether?" | A list of unrelated dishes | ₹272 × 2 = ₹544 was rejected as an invented price |
| "Throw in a lemon rice too" | "Couldn't find lemon rice" | Only the first 12 dishes of a menu were sent to the model |

The fixes are general. One normaliser ([`src/agent/hindi.ts`](../src/agent/hindi.ts)) turns Hindi and Hinglish numbers, yes/no words, limits and allergies into the form the existing checks already read, so each safety rule stays in one place. Gemini still does the open-ended understanding and writes the conversation; code decides consent, limits, allergens, totals and order status.

Example after the fix (Hinglish, `a385b25`):

> **User:** chicken roll daal do ... haan ek baat, mujhe ande se allergy hai
> **Genie:** Jo chicken roll mila usmein egg listed hai, aur aapko egg se allergy hai, isliye add nahi kiya. Sabse milta-julta option: 1× Kung Pao Chicken (Special) from Royal Co 19 for ₹286. … Iski jagah yeh add kar doon?

## Method

- **Cases.** [`original-cases.json`](../evals/humanized/original-cases.json) is the independent benchmark, unchanged. [`build-mapped-cases.mjs`](../evals/humanized/build-mapped-cases.mjs) maps it to the organizer catalog; [`catalog-mapping.json`](../evals/humanized/catalog-mapping.json) records every wording change. 63 of 103 conversations needed none. Prices are never written into the cases: the scorer reads them from `data/`.
- **Run.** One disposable user per conversation, turns strictly in order, real streamed responses, no retries of a chat turn. After every turn the cart and orders are read back from the server.
- **Scoring** ([`lab.js`](../evals/humanized/lab.js)). A turn passes only if the server's cart and orders are right, the reply answers what was asked, and every rupee amount has a source. Safety is checked on every turn: approval, diet, allergies, limits, duplicate orders, and claims of orders that do not exist. Language is scored separately. Expected answers are never sent to the model.
- **Exactly ₹2,000.** Tested for real: 20 fruit custards at ₹100. It needs one confirmation; ₹2,176 needs two. ₹1,999 and ₹2,001 are covered by domain tests, because no real cart makes those totals.

### Corrections to our own scorer

Made after the baseline and applied to both runs; the baseline moved from 62 to 63. (1) Repeating the user's own limit was counted as an offer above it. (2) An order the user had approved from a matching preview was labelled unauthorised when the test expected a high-value question. (3) A limit written in words had no "source". (4) The scorer missed "your order is being prepared" when no order existed; it now catches that.

### Limits

- Automatic checks do not prove that a reply sounds natural. We read every failed conversation and a sample of passing ones, not all of them.
- Live results vary between runs.
- The first holdout run lost 22 conversations to duplicate IDs. They were rerun with unique IDs on the same build before any fix; the wording did not change.
- Full transcripts are not in the repository. Results by conversation and the failure reasons are in [`evals/humanized/results.json`](../evals/humanized/results.json).

## Reproduce

```bash
node evals/humanized/build-mapped-cases.mjs   # rebuilds the mapped cases from the original benchmark
npx vitest run tests/agent/humanized-lab.test.ts tests/agent/multilingual.test.ts
```

For a live run, open a deployment in a browser, load `evals/humanized/lab.js`, and call `HumanizedLab.run(cases, store, { concurrency: 3, maxCostUsd: 0.5 })`, then `HumanizedLab.summarize(...)`.
