# Browser checks

Real-Chrome journeys against a local server with the mock provider and disposable accounts. They need Chrome, so CI does not run them. CI runs the unit, integration, red-team and mock evaluation suites.

Start the app with `GENIE_PROVIDER=mock npm run dev`, then:

```bash
npm i --no-save playwright-core
node scripts/browser/signup-journey.mjs
```

Set `CHROME_PATH` if Chrome is not at `/usr/bin/google-chrome`, and `APP_BASE_URL` for another local port. Never point these at the public site: they create accounts and place simulated orders.

| Script | Checks |
| --- | --- |
| `signup-journey.mjs` | Real sign-up form, wrong password, log in, order once on a double click, Hindi replies, errors; desktop and phone |
| `voice.mjs` | Mic with simulated speech: stays on through pauses until stopped, live text, every phrase kept, each failure explained |
| `responsive.mjs` | Layout at common screen sizes |
| `overflow.mjs` | No sideways scrolling |
| `continuity.mjs` | Cart shared live between the web chat and an MCP client |
| `groups.mjs` | Shared-link group ordering |
| `panels.mjs` | "Why this?" and "What the assistant saw" |
| `planner.mjs` | Meal planner to cart |
| `moving-menu.mjs` | The chat's moving dishes: an orderable one previews that exact dish, others say why not; three diets and cities |
| `diet-switch.mjs` | Changing the saved diet from the chat: commands, questions, refusals, and a cart that no longer fits |
| `home-thali.mjs` | Each of the eight home-page bowls starts its own cuisine request; four screen sizes |
| `planner-buttons.mjs` | Every planner button puts the planner on screen; laptop and phone |
| `qa-handoff.mjs` | Core order journey |
| `qa-mobile-panel.mjs` | Phone cart panel |
| `demo-rehearsal.mjs` | The full demo script |
| `stale-form.mjs`, `planner-language.mjs` | Planner form and planner wording |

`live-chat-driver.js` and `catalog-controls-browser.js` are different: they run in a browser tab on a deployment. See [EVAL_REPLAY.md](../../docs/EVAL_REPLAY.md).
