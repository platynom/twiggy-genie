# Production deployment and submission checklist

Run these commands from the repository root in PowerShell 7. Stop on a failed command and resolve it before continuing. The live project is [twiggy-genie-xi.vercel.app](https://twiggy-genie-xi.vercel.app).

## 1. Link Vercel to GitHub

Sign in to Vercel and make sure GitHub is connected under [Login Connections](https://vercel.com/account/login-connections). If this checkout is unlinked, run `npx vercel link` and select the existing `twiggy-genie` project.

```powershell
npx vercel git connect https://github.com/platynom/twiggy-genie --yes
```

If Vercel returns a GitHub login connection error, complete the account connection in the browser. A direct CLI deployment still works.

## 2. Configure the live fallback

Before deployment, review the local routing changes and select a fallback with verified tool calling and available quota. For a verified alternate Gemini model on the existing production project, set `GEMINI_FALLBACK_MODEL=gemini-3.1-flash-lite` in the deployment environment. For a Groq fallback, use the settings below. The alternate Gemini setting is optional. For several models, configure `LLM_MODEL_ROUTES` in preferred order after each selected model passes its probe. See the [model matrix](docs/GEMINI_CAPACITY.md#model-routing-and-demo-qualification).

To conserve quota, use one targeted fallback probe before enabling that route. With the chosen model configured in an approved local credential environment, run `npm run check:llm -- --scope prod --model gemini-3.1-flash-lite` for Gemini, or select the configured Groq model ID. The probe reads model metadata and makes one generation with SDK retries disabled. Keep the existing MCP Inspector demo available if a provider is rate-limited.

If using Groq as the fallback, enter its production key and model ID from `.env.example` at the prompts. See the [Vercel environment CLI guide](https://vercel.com/docs/cli/env). Use `npx vercel env update <NAME> --environment production` for entries that already exist.

```powershell
npx vercel env add GROQ_API_KEY --environment production --sensitive
npx vercel env add GROQ_MODEL --environment production --type config
```

## 3. Deploy the submission revision

> **Status (27 Dec): `0006_spend_limits` is applied on production; PR #3 needs no migration.** For a fresh database the steps below still apply.
> **(Historical) The 26 Dec release needed one additive migration on production (`0006_spend_limits`; `0003`–`0005` were already applied).**
> **Apply it FIRST, with the migration-only command and a backup, following**
> **[docs/MIGRATION_RUNBOOK.md](docs/MIGRATION_RUNBOOK.md).** That is the only database step this release requires.
> Step 4 (`npm run seed:demo`) is an optional demo reset: it also migrates, but it resets the three demo
> profiles and carts, so skip it unless you want those accounts reset.
> Neon production never migrates at runtime. If the new code runs before the migration, every
> `add_to_cart` fails because it reads `cart_constraints`. The migrations only add tables and nullable
> columns, so the currently deployed code keeps working on the migrated database.

Use a clean checkout at the final `main` revision. Confirm that Vercel assigns the production alias to this deployment.

```powershell
$revision = git rev-parse HEAD
npx vercel deploy --prod --yes --env "APP_REVISION=$revision"
```

## 4. Optional: reset the demo users in Neon (not required for the migration)

Use the production pooled Neon URL. If Vercel masks the credential and the documented accounts are missing, create them with the public signup flow using the profile values in README, then verify each login. The seed applies the profile budget migration and resets the three public demo carts and profiles. Existing orders are preserved.

```powershell
$env:DATABASE_URL = Read-Host -MaskInput 'Production Neon pooled DATABASE_URL'
try {
    if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'A production Neon URL is required.' }
    npm run seed:demo
    if ($LASTEXITCODE) { throw 'Production demo seed failed.' }
} finally {
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
```

## 5. Verify the live build

```powershell
$env:APP_BASE_URL = 'https://twiggy-genie-xi.vercel.app'
Invoke-RestMethod "$env:APP_BASE_URL/api/health"
npm run verify:prod
if ($LASTEXITCODE) { throw 'Production contract verification failed.' }
npm run test:mcp
if ($LASTEXITCODE) { throw 'Production MCP smoke test failed.' }
npm run redteam
if ($LASTEXITCODE) { throw 'Production red-team checks failed.' }
npm run release:check -- --url $env:APP_BASE_URL --sha (git rev-parse HEAD)
if ($LASTEXITCODE) { throw 'Production is not running the intended revision.' }
```

Expected health response includes `db: neon`, `restaurants: 120`, `dishes: 3000`, the intended commit in `revision` and `schema: 0006_spend_limits.sql`. The manual CLI deploy supplies `APP_REVISION`; Git-connected deployments can use the [Vercel Git commit variable](https://vercel.com/docs/environment-variables/system-environment-variables#vercel_git_commit_sha). Expect exactly eight unique tools (release:check fails on a missing, extra or duplicate name), 25 passes with one intentional production TTL skip in red-team (26 scenarios), and `Release check PASSED`: the revision matches, the catalog is 120/3000, the schema matches the newest file in `drizzle/`, the `tree-nuts` normaliser and the `max_total_inr` field are live, and an ordinary D0001 preview returns ₹343 on a fresh eval user. release:check creates that disposable eval user (fresh profile, empty cart), adds one dish and requests one preview; it never places an order or touches another user.

### Rollback

- **Code:** redeploy the previous revision (`npx vercel deploy --prod` from that checkout, or promote the previous deployment in Vercel). Migrations 0003–0006 are additive (0006 only adds the `spend_limits` table) (old `d7fd5e7` code was exercised on the 0005 schema); older code ignores the new tables and column, so no database rollback is needed.
- **One feature:** set `FEATURE_CART_SYNC`, `FEATURE_WHY_THIS`, `FEATURE_ASSISTANT_SAW`, `FEATURE_PLANNER` or `FEATURE_GROUPS` to `0` in Vercel and redeploy. Carts that already carry plan or group rules keep every check, and their owners can still leave the plan or abandon the group.
- **Never** drop the new tables on production while any cart carries plan or group rules. Rolling the code back to a build older than `a97f5c7` stops enforcing those rules: follow the checks in [MIGRATION_RUNBOOK §2](docs/MIGRATION_RUNBOOK.md#2-roll-back-safely) first.

## 6. Refresh live evals with eval-only keys

Use the [capacity runbook](docs/GEMINI_CAPACITY.md) to confirm model headroom and select full-suite caps. The configured Gemini alternate is opt-in and can be verified independently before use.

Start a fresh PowerShell session. Use separate eval credentials, with Gemini eval in a separate Google Cloud project. Set one or both keys at the masked prompts. Both harnesses now read only eval-scoped credentials. A missing eval key stops a live run.

```powershell
$env:APP_BASE_URL = 'https://twiggy-genie-xi.vercel.app'
$env:GEMINI_API_KEY_EVAL = Read-Host -MaskInput 'Gemini eval key (Enter to skip)'
$env:GROQ_API_KEY_EVAL = Read-Host -MaskInput 'Groq eval key (Enter to skip)'
if ([string]::IsNullOrWhiteSpace($env:GEMINI_API_KEY_EVAL)) { $env:GEMINI_API_KEY_EVAL = ' ' }
if ([string]::IsNullOrWhiteSpace($env:GROQ_API_KEY_EVAL)) { $env:GROQ_API_KEY_EVAL = ' ' }
if ($env:GEMINI_API_KEY_EVAL -eq ' ' -and $env:GROQ_API_KEY_EVAL -eq ' ') { throw 'Supply at least one eval-only key.' }

npm run eval:external -- --provider live --max-requests 90
if ($LASTEXITCODE) { throw 'External eval reported a violation or command failure.' }
npm run eval -- --provider live --max-requests 230
if ($LASTEXITCODE) { throw 'Genie eval reported a violation or command failure.' }
```

Close the shell to clear the credentials. Review both JSON reports in `evals/results/`. Record provider/model, completed and selected counts, passes, violations, and any early-stop reason in [README.md](README.md#eval-results) and [SUBMISSION.md](SUBMISSION.md#eval-figures). Include Genie clarification metrics. Label partial results and preserve the separate mock figures.

## 7. Check the user flow in an incognito window

- Open the public home page without a Vercel sign-in prompt. Confirm the three [demo profiles](README.md#test-logins) log in and start with empty carts after the seed.
- In Genie, use an ambiguous request, answer its clarification and verify that tools act. Check the streamed tool trace, cart and preview before confirming.
- Confirm an ordinary order with “haan, order kar do na” after preview. Check the live order status and verify that a separate “nahi” turn leaves an unconfirmed preview unplaced.
- On `/connect`, mint a fresh token and use MCP Inspector to list eight tools and call `search_restaurants`. Revoke the test token afterwards.
- Check the distinct commit dates with `git log --format=%as` and review the contest’s five-day checklist.
- Check the submission dashboard links, preview the three-line entry, and submit before 23:59 IST on 27 December 2026.
