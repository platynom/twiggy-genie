/**
 * What: Read-only schema and data check, for before and after a migration.
 * Why: Confirms every migration file is recorded, the tables/columns the code needs exist, and
 *      catalog/user/order counts are what they were. Issues only SELECT statements.
 * Usage: DATABASE_URL=... npm run db:verify   |   npm run db:verify -- --pglite <dir>
 */
import { createDb, extractRows, migrationStatus } from '../src/db/client';
import { getArgValue } from '../src/agent/eval-args';

const REQUIRED: Record<string, string[]> = {
  cart_constraints: ['user_id', 'source', 'group_id', 'portions', 'cap_inr', 'diners', 'revision', 'cuisine', 'max_spice', 'max_eta_minutes'],
  spend_limits: ['user_id', 'max_total_inr', 'created_at', 'updated_at'],
  order_previews: ['constraint_digest'],
  groups: ['id', 'owner_id', 'status', 'restaurant_id', 'planned_portions', 'reserved_diners', 'cap_inr', 'revision', 'frozen_revision', 'applied_revision', 'order_id', 'expires_at', 'max_spice', 'max_eta_minutes', 'frozen_snapshot'],
  group_members: ['id', 'group_id', 'user_id', 'role', 'alias', 'extra_diet', 'extra_allergens', 'ready_revision', 'ready_digest'],
  group_contributions: ['id', 'group_id', 'member_id', 'dish_id', 'quantity', 'status'],
  group_invites: ['id', 'group_id', 'token_hash', 'expires_at', 'revoked_at'],
};

async function main() {
  const argv = process.argv.slice(2);
  const pglite = getArgValue(argv, '--pglite');
  const url = pglite ? undefined : process.env.DATABASE_URL?.trim();
  if (!pglite && !url) throw new Error('Set DATABASE_URL in this shell, or pass --pglite <dir>.');
  const handle = await createDb(url ? { databaseUrl: url, migrate: false } : { pgliteDataDir: pglite, databaseUrl: '', migrate: false });
  let failed = 0;
  const check = (ok: boolean, name: string, detail: string) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(28)} ${detail}`); };
  try {
    const db = handle.db;
    const status = await migrationStatus(db);
    check(status.pending.length === 0, 'migrations recorded', status.pending.length ? `pending: ${status.pending.join(', ')}` : `${status.applied.length} files, latest ${status.applied.at(-1)}`);
    const cols = extractRows<{ table_name: string; column_name: string }>(await db.execute(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
    ));
    for (const [table, needed] of Object.entries(REQUIRED)) {
      const have = new Set(cols.filter((c) => c.table_name === table).map((c) => c.column_name));
      const missing = needed.filter((c) => !have.has(c));
      check(missing.length === 0, `table ${table}`, missing.length ? `missing ${missing.join(', ')}` : 'ok');
    }
    const n = async (sqlText: string) => extractRows<{ n: number }>(await db.execute(sqlText))[0]?.n ?? 0;
    const counts = {
      restaurants: await n('SELECT COUNT(*)::int AS n FROM restaurants'),
      dishes: await n('SELECT COUNT(*)::int AS n FROM dishes'),
      users: await n('SELECT COUNT(*)::int AS n FROM users'),
      orders: await n('SELECT COUNT(*)::int AS n FROM orders'),
    };
    check(counts.restaurants === 120 && counts.dishes === 3000, 'catalog 120/3000', `${counts.restaurants}/${counts.dishes}`);
    console.log(`INFO  users=${counts.users} orders=${counts.orders} (compare with the pre-migration run)`);
    if (status.pending.length === 0) {
      const plan = await n(`SELECT COUNT(*)::int AS n FROM cart_constraints WHERE source = 'plan'`);
      const grp = await n(`SELECT COUNT(*)::int AS n FROM cart_constraints WHERE source = 'group'`);
      console.log(`INFO  carts with plan rules=${plan}, imported group carts=${grp} (keep both protected on any rollback)`);
    }
  } finally {
    await handle.close();
  }
  console.log(failed ? `\nSchema check FAILED (${failed})` : '\nSchema check PASSED');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(`[db:verify] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
