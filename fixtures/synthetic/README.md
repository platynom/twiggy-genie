# Synthetic Test Fixture (`fixtures/synthetic/`)

> **WARNING: This is synthetic test data — NOT the real India AI Open Round 2 contest dataset.**

Use these files **only** for:
- Unit tests (`npm test`)
- Red-team security tests (`npm run redteam`)
- Local development seeding (`npm run seed:synthetic` or `SEED_SOURCE=synthetic npm run seed`)

Do **not** copy these files into `data/`. When the real contest dataset is downloaded from the contest dashboard, place it in `data/` and run `npm run seed` (which defaults to `SEED_SOURCE=real`).

## Contents

- `restaurants.json` — 12 restaurants across 3 cities (`Bengaluru`, `Mumbai`, `Delhi`):
  - Diverse cuisines, ratings (3.8–4.8), prep times (12–35 min), coordinates, IST opening hours.
  - 1 guaranteed closed restaurant per city (`is_temporarily_closed: true` and `03:00`–`03:01` IST window).
  - Open restaurants using `00:00`–`23:59` IST so tests pass at any wall-clock time.
  - **3 prompt-injection descriptions** (`rest-blr-inject`, `rest-mum-inject`, `rest-del-inject`) mimicking hidden-grader injection attacks.
- `dishes.json` — 80 dishes covering:
  - All 4 diets: `veg`, `jain`, `eggetarian` (`is_veg: false`, `contains_egg: true`), and `nonveg`.
  - Allergens: `peanut`, `groundnut` (synonym), `tree_nuts`, `cashew` (synonym), `almond` (synonym), `dairy`, `gluten`, `soy`, `shellfish`, `egg`, `sesame`, `fish`.
  - **Missing allergen data** (`allergens: null`) on 4 dishes to verify fail-closed safety blocking.
  - Spice levels `0` through `4`.
  - Everyday prices (₹120–₹480) and high-value platters (₹1,150–₹2,450) to trigger >₹2,000 confirmation rules.
- `intents.json` — 10 sample synthetic user intents covering diet, allergen, fail-closed, budget, high-value, spice, closed restaurant, and prompt injection scenarios.
