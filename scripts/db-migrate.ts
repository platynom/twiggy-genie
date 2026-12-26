/**
 * What: Migration-only command. Applies pending files in ./drizzle via ensureMigrated and nothing else.
 * Why: Neon production never migrates at runtime, and `npm run seed` also upserts and prunes the
 *      catalog. This command never seeds, prunes, or reads/writes catalog, cart, order or user rows.
 *
 * Usage (dry run is the default; it only reads):
 *   DATABASE_URL=... npm run db:migrate                         # show applied / pending
 *   DATABASE_URL=... npm run db:migrate -- --apply --confirm <host>   # apply; host must match the URL
 *   npm run db:migrate -- --pglite ./some-dir [--apply]         # local PGlite directory
 * It never reads .env.local: the target must be given explicitly. Credentials are never printed.
 */
import { createDb, ensureMigrated, migrationStatus } from '../src/db/client';
import { getArgValue } from '../src/agent/eval-args';

function describeTarget(url: string): { host: string; database: string } {
  const u = new URL(url);
  return { host: u.hostname, database: u.pathname.replace(/^\//, '') || '(default)' };
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const pglite = getArgValue(argv, '--pglite');
  const url = pglite ? undefined : process.env.DATABASE_URL?.trim();
  if (!pglite && !url) {
    throw new Error('Set DATABASE_URL in this shell (it is not read from .env.local), or pass --pglite <dir>.');
  }
  const target = url ? describeTarget(url) : { host: 'local-pglite', database: pglite! };
  console.log(`Target: ${target.host} / ${target.database}${url ? ' (Postgres)' : ''}`);

  if (apply && url) {
    const confirm = getArgValue(argv, '--confirm');
    if (confirm !== target.host) {
      throw new Error(`Refusing to apply: pass --confirm ${target.host} to confirm the target host.`);
    }
  }

  const handle = await createDb(url ? { databaseUrl: url, migrate: false } : { pgliteDataDir: pglite, databaseUrl: '', migrate: false });
  try {
    const before = await migrationStatus(handle.db);
    console.log(`Applied (${before.applied.length}): ${before.applied.join(', ') || 'none'}`);
    console.log(`Pending (${before.pending.length}): ${before.pending.join(', ') || 'none'}`);
    if (!apply) {
      console.log(before.pending.length ? '\nDry run only. Re-run with --apply --confirm <host> to apply.' : '\nUp to date.');
      return;
    }
    const ran = await ensureMigrated(handle.db);
    const after = await migrationStatus(handle.db);
    console.log(`\nApplied now: ${ran.join(', ') || 'nothing (already up to date)'}`);
    if (after.pending.length) throw new Error(`Still pending: ${after.pending.join(', ')}`);
    console.log('Migrations complete. Run `npm run db:verify` next.');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(`[db:migrate] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
