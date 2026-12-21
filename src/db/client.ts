import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { neon } from '@neondatabase/serverless';
import { drizzle as drizzleNeon, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import * as schema from './schema';

export type AppDb = PgliteDatabase<typeof schema> | NeonHttpDatabase<typeof schema>;

export interface DbHandle {
  db: AppDb;
  close: () => Promise<void>;
  kind: 'pglite' | 'neon';
}

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'drizzle');

/**
 * Applies SQL statements in `drizzle/*.sql` directly.
 * Safe to call repeatedly (uses CREATE TABLE/INDEX IF NOT EXISTS fallback on first boot
 * and records applied files in `__twiggy_migrations`).
 */
export async function ensureMigrated(db: AppDb): Promise<void> {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }
  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  if (sqlFiles.length === 0) return;

  // Use raw execute on the underlying client/db for multi-statement DDL.
  const executor = db as PgliteDatabase<typeof schema>;
  await executor.execute(`
    CREATE TABLE IF NOT EXISTS "__twiggy_migrations" (
      "name" text PRIMARY KEY,
      "applied_at" timestamptz NOT NULL DEFAULT now()
    );
  `);

  const appliedRes = await executor.execute(`SELECT "name" FROM "__twiggy_migrations"`);
  const applied = new Set(
    (appliedRes.rows as Array<{ name: string }>).map((r) => r.name),
  );

  for (const file of sqlFiles) {
    if (applied.has(file)) continue;
    const rawSql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
    const statements = rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const stmt of statements) {
      await executor.execute(stmt);
    }
    const escaped = file.replace(/'/g, "''");
    await executor.execute(
      `INSERT INTO "__twiggy_migrations" ("name") VALUES ('${escaped}') ON CONFLICT DO NOTHING`,
    );
  }
}

export async function createDb(opts?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
  migrate?: boolean;
}): Promise<DbHandle> {
  const databaseUrl = opts?.databaseUrl ?? process.env.DATABASE_URL;
  const shouldMigrate = opts?.migrate ?? true;

  if (databaseUrl && databaseUrl.trim().length > 0) {
    const sqlClient = neon(databaseUrl.trim());
    const db = drizzleNeon(sqlClient, { schema });
    if (shouldMigrate) {
      await ensureMigrated(db);
    }
    return {
      db,
      kind: 'neon',
      close: async () => {
        // Neon HTTP driver is stateless; nothing to close.
      },
    };
  }

  const dataDir = opts?.pgliteDataDir ?? process.env.PGLITE_DATA_DIR ?? './pglite-data';
  const client =
    dataDir === 'memory://' ? new PGlite() : new PGlite(path.resolve(process.cwd(), dataDir));
  await client.waitReady;
  const db = drizzlePglite(client, { schema });

  if (shouldMigrate) {
    await ensureMigrated(db);
  }

  return {
    db,
    kind: 'pglite',
    close: async () => {
      await client.close();
    },
  };
}

declare global {
  var __twiggyDbPromise: Promise<DbHandle> | undefined;
}

export async function getDbHandle(): Promise<DbHandle> {
  if (!globalThis.__twiggyDbPromise) {
    globalThis.__twiggyDbPromise = createDb();
  }
  return globalThis.__twiggyDbPromise;
}

export async function getDb(): Promise<AppDb> {
  const handle = await getDbHandle();
  return handle.db;
}

export async function closeDb(): Promise<void> {
  if (globalThis.__twiggyDbPromise) {
    const handle = await globalThis.__twiggyDbPromise;
    await handle.close();
    globalThis.__twiggyDbPromise = undefined;
  }
}
