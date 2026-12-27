# Neon migration runbook (0003_cart_constraints, 0004_groups, 0005_review_bindings)

> **Status (27 Dec 2026):** production Neon is at `0006_spend_limits` (all of 0003–0006 applied; health reports `schema: 0006_spend_limits.sql`). The steps below are kept for reference and for a fresh environment. PR #3 adds no migration.

Owner-run only. Nothing in this repository changes production by itself: Neon production never
migrates at runtime (`createDb` skips `ensureMigrated` when `DATABASE_URL` is set and
`NODE_ENV=production`), builds never open a database connection (verified by building with an
unreachable `DATABASE_URL`), and CI only uses local PGlite.

## What the migrations do

Additive only. `0003` creates `cart_constraints` and adds the nullable column
`order_previews.constraint_digest`. `0004` creates `groups`, `group_members`, `group_contributions`
and `group_invites` with foreign keys and unique indexes. No existing column, row, index or
constraint is changed or dropped; no catalog, user, cart or order row is touched. `0005` adds seven
nullable columns and nothing else: `cart_constraints.cuisine / max_spice / max_eta_minutes` (a plan's
preferences stay enforced on the cart), `groups.max_spice / max_eta_minutes / frozen_snapshot` (group
preferences and the exact lines, prices and total the host approved) and `group_members.ready_digest`
(a guest's "ready" is bound to the version they saw). The currently
deployed code (`4c8012e` / `652d484`) does not reference the new objects and keeps working on the
migrated schema, which is why the migration can and must run before the new code is deployed.

Each file runs in one transaction behind a Postgres advisory lock (`ensureMigrated` in
`src/db/client.ts`): a failure rolls that file back completely and leaves it unrecorded; concurrent
runs apply each file once. Rehearsed on a populated database created by `652d484` (catalog, a user
with an allergy, a placed order, an outstanding preview): counts unchanged, the pre-upgrade preview
still placed its order. Tests: `tests/db/migrations.test.ts`.
`0005` was rehearsed the same way on a database seeded by `d7fd5e7`: dry run → apply → idempotent rerun →
`db:verify` PASSED (log: evidence `final-pass/migration-rehearsal-0005.txt`); a unit test upgrades a 0004
database holding a frozen group and asserts its row is unchanged; the old `d7fd5e7` code applied a
plan and froze/imported a group on the 0005 schema (code rollback works without undoing 0005).

**Behaviour after 0005 for drafts already in flight:** a group frozen before 0005 has no approved
snapshot, so its import returns `GROUP_REVIEW_REQUIRED` and reopens it once (host approves again);
guests marked ready before 0005 must tap "ready" again. Plans attached before 0005 keep their diet,
allergy and cap rules; they have no cuisine/spice/ETA rule stored (none was enforced then).

**Required for this release: migration only.** `npm run db:migrate` (dry run, then `--apply --confirm
<host>`) and `npm run db:verify`. Reseeding or the demo reset is optional, never part of the migration.

## Commands

`npm run db:migrate` is migration-only: it calls `ensureMigrated` and never seeds, prunes or upserts.
It reads `DATABASE_URL` only from the current shell (never `.env.local`), never prints credentials,
is a dry run unless `--apply` is given, and refuses to apply unless `--confirm <host>` matches the
URL's host. `npm run db:verify` is read-only (SELECT only).

Use the **direct (non-pooled)** Neon connection string for DDL. PowerShell:

```powershell
$env:DATABASE_URL = Read-Host -MaskInput 'Neon DIRECT connection string (production branch)'
try {
  # 0. Before: record counts and pending files (read-only)
  npm run db:verify          # expect FAIL on the pending-file lines only; note users/orders counts
  npm run db:migrate         # dry run: lists every pending file (0005_review_bindings.sql if 0003/0004 are already applied)

  # 1. Backup (see next section) — do not skip

  # 2. Apply (replace with the host printed on the "Target:" line)
  npm run db:migrate -- --apply --confirm ep-xxxx-xxxx.ap-southeast-1.aws.neon.tech

  # 3. Verify
  npm run db:verify          # expect "Schema check PASSED" and the same users/orders counts
} finally { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
```

Then deploy (DEPLOY_CHECKLIST §3) and run `npm run release:check -- --url <prod> --sha <commit>`,
which fails unless `/api/health` reports `schema: 0005_review_bindings.sql`. release:check creates one
disposable eval user (fresh profile and empty cart), adds one dish and requests one preview; it never
places an order and touches no other user's data.

## 1. Back up first

Pick at least one (Neon docs: [Backup & restore](https://neon.com/docs/guides/backup-restore),
[CLI snapshots](https://neon.com/docs/cli/snapshots)).

- **Snapshot (recommended, persists beyond the history window):** Console → Backup & restore →
  Create snapshot on the production branch, or `neon snapshots create --branch <production-branch> --name pre-0003-0004`.
  The Free plan allows one manual snapshot.
- **Instant restore window:** check Settings → history retention covers the time until you have
  verified the release; restore can only reach back that far.
- **Logical dump (independent of Neon):** `pg_dump "$DATABASE_URL" -Fc -f twiggy-pre-0003.dump`
  with a `pg_dump` at least as new as the server (Neon project runs PG 18).
- **Optional rehearsal on real data:** `neon branches create --name migration-test --parent <production-branch>`,
  run steps 0–3 against that branch's connection string, then `neon branches delete migration-test`.

## 2. Roll back safely

The restrictions to protect: any cart with a `cart_constraints` row (a meal plan or an imported
group order) must never become an unrestricted, editable checkout, and a preview approved under a
plan must not be redeemed under rules that no longer check it. Code from before `0ba457d` ignores
these tables, so **an old build would silently stop enforcing them**.

Choose the lightest option that solves the problem:

1. **Feature switch (preferred, no data change).** Set `FEATURE_PLANNER=0` and/or `FEATURE_GROUPS=0`
   (and the other `FEATURE_*` as needed) in Vercel and redeploy the same revision. Creation stops;
   every existing plan/group cart keeps every check; owners can still leave plans and abandon groups.
2. **Code rollback with the schema kept.** First check, read-only:
   ```sql
   SELECT source, COUNT(*) FROM cart_constraints GROUP BY source;
   SELECT COUNT(*) FROM order_previews WHERE constraint_digest IS NOT NULL AND used_at IS NULL AND expires_at > now();
   ```
   If both are zero (no constrained carts, no live constrained previews), redeploy the previous
   revision. If not zero, either wait (previews expire in 10 minutes; ask hosts to order or abandon
   via the group page) or, as an explicit owner decision, neutralise only those carts before the old
   code goes live, in one transaction:
   ```sql
   BEGIN;
   -- Retire approvals made under plan/group rules so old code cannot redeem them.
   UPDATE order_previews SET used_at = now()
     WHERE constraint_digest IS NOT NULL AND used_at IS NULL;
   -- Empty only constrained carts (items cascade). The rule rows stay, so moving forward again restores enforcement.
   DELETE FROM carts WHERE user_id IN (SELECT user_id FROM cart_constraints);
   COMMIT;
   ```
   Orders, users, the catalog and all other carts are untouched.
3. **Schema rollback (last resort; not needed for a code rollback).** Only after option 2's checks are
   zero and the old code is live. Reverse order, inside one transaction:
   For `0005` alone (keeps 0003/0004):
   ```sql
   BEGIN;
   ALTER TABLE cart_constraints DROP COLUMN cuisine, DROP COLUMN max_spice, DROP COLUMN max_eta_minutes;
   ALTER TABLE groups DROP COLUMN max_spice, DROP COLUMN max_eta_minutes, DROP COLUMN frozen_snapshot;
   ALTER TABLE group_members DROP COLUMN ready_digest;
   DELETE FROM "__twiggy_migrations" WHERE name = '0005_review_bindings.sql';
   COMMIT;
   ```
   For everything (drop 0005's columns first, as above):
   ```sql
   BEGIN;
   DROP TABLE group_invites, group_contributions, group_members, groups;
   DROP TABLE cart_constraints;
   ALTER TABLE order_previews DROP COLUMN constraint_digest;
   DELETE FROM "__twiggy_migrations" WHERE name IN ('0003_cart_constraints.sql', '0004_groups.sql', '0005_review_bindings.sql');
   COMMIT;
   ```
   Never run this while any `cart_constraints` row exists or while the new code is deployed.
4. **Restore from the snapshot / point in time.** Discards every write since the backup (new orders
   and signups included). Use only if data was damaged; announce the window first.

Never reseed to "undo" a migration: `npm run seed` upserts the catalog and prunes non-catalog
restaurants; it is not a rollback.
