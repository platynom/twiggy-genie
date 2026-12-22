# Set up Twiggy Genie on a new laptop

The [GitHub repository](https://github.com/platynom/twiggy-genie) contains the app, MCP server, deployment configuration, pinned dependencies, database migrations, tests, evaluation scripts, archived reports and demo documentation. The official catalog and all 40 organizer intents are in `data/`. Synthetic fixtures are in `fixtures/synthetic/`.

## Run locally on Windows

Install Git and Node.js 22, then run these commands in PowerShell:

```powershell
git clone https://github.com/platynom/twiggy-genie.git
Set-Location twiggy-genie
npm ci
$env:GENIE_PROVIDER = 'mock'
npm run seed
npm run seed:demo
npm run dev
```

Open [the local app](http://localhost:3000). Use one of the [public demo accounts](../README.md#test-logins). The seed commands build a fresh local PGlite catalog and demo profiles. Keep `DATABASE_URL` unset when seeding locally. Everything in this flow runs without AI API keys.

## Resume production work

- Sign in to the same GitHub, Vercel and Neon accounts or teams. The [live site](https://twiggy-genie-xi.vercel.app) and its Neon database are hosted separately from the laptop. Existing production accounts, orders and carts live in Neon.
- Use `.env.example` for variable names. Local `.env*` files and real credentials are excluded from the public repository. Before wiping the laptop, confirm you can access any required local-only credentials through your approved secret store or recreate them through the provider. Keep eval and production credentials separate. See the [deployment checklist](../DEPLOY_CHECKLIST.md).
- GitHub holds the source and migrations. Local PGlite databases, build caches, installed dependencies and scratch logs are reproducible or contain local state. Recreate the seeded catalog and demo accounts using the commands above. For meaningful personal local database state, export it separately to private storage before wiping the laptop.
- Use the [model and quota guide](GEMINI_CAPACITY.md) to configure an ordered fallback and verify selected models. Use the [interview guide](INTERVIEW_PREP.md) for the demo and MCP Inspector backup.

## Evaluation history

Full shareable reports are under `evals/results/`. The [local mock-run index](../evals/results/local-mock-run-index.json) preserves metrics from laptop-only mock reports. It includes per-task outcomes and timings. The raw logs, database directories, prompts and diagnostic text are excluded from that index.
