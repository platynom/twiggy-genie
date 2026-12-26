/**
 * What: Unified Drizzle DB factory choosing Neon serverless Pool or lazy embedded PGlite.
 * Why: Caches connections on globalThis and runs SQL migrations once per cold boot.
 * Called by: All API routes, /mcp, seed script, and tests.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Pool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema';

/**
 * Shared Postgres database type usable with both PGlite (local/tests) and
 * Neon `neon-serverless` Pool (production). Both support interactive SQL
 * transactions via `.transaction(...)`.
 */
export type AppDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: AppDb;
  close: () => Promise<void>;
  kind: 'pglite' | 'neon';
}

export function extractRows<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object' && 'rows' in res) {
    const rows = (res as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as T[];
  }
  return [];
}

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'drizzle');

/**
 * Applies SQL statements in `drizzle/*.sql` directly.
 * Safe to call repeatedly; records applied files in `__twiggy_migrations`.
 */
/** Arbitrary constant key for pg_advisory_xact_lock: serialises concurrent migrators. */
const MIGRATION_LOCK_KEY = 727274001;

/** Migration files in apply order, and which of them this database has recorded. */
export async function migrationStatus(db: AppDb, dir = MIGRATIONS_DIR): Promise<{ files: string[]; applied: string[]; pending: string[] }> {
  if (!fs.existsSync(dir)) throw new Error(`Migrations directory not found: ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const exists = extractRows<{ t: string | null }>(await db.execute(`SELECT to_regclass('public."__twiggy_migrations"')::text AS t`))[0]?.t;
  const applied = exists
    ? extractRows<{ name: string }>(await db.execute(`SELECT "name" FROM "__twiggy_migrations" ORDER BY "name"`)).map((r) => r.name)
    : [];
  return { files, applied, pending: files.filter((f) => !applied.includes(f)) };
}

/**
 * Applies pending migrations in file order. Each file runs in ONE transaction (Postgres DDL is
 * transactional): either every statement and its "__twiggy_migrations" row commit, or nothing does.
 * An advisory lock plus a re-check inside it make concurrent runs (two cold starts, a deploy and a
 * manual run) apply each file exactly once. Never seeds or touches catalog, cart or order rows.
 */
export async function ensureMigrated(db: AppDb, dir = MIGRATIONS_DIR): Promise<string[]> {
  if (!fs.existsSync(dir)) {
    throw new Error(`Migrations directory not found: ${dir}`);
  }
  const sqlFiles = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  if (sqlFiles.length === 0) return [];

  await db.execute(`
    CREATE TABLE IF NOT EXISTS "__twiggy_migrations" (
      "name" text PRIMARY KEY,
      "applied_at" timestamptz NOT NULL DEFAULT now()
    );
  `);

  const appliedRes = await db.execute(`SELECT "name" FROM "__twiggy_migrations"`);
  const applied = new Set(extractRows<{ name: string }>(appliedRes).map((r) => r.name));
  const newlyApplied: string[] = [];

  for (const file of sqlFiles) {
    if (applied.has(file)) continue;
    const rawSql = fs.readFileSync(path.join(dir, file), 'utf-8');
    const statements = rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    const escaped = file.replace(/'/g, "''");

    const ran = await db.transaction(async (tx) => {
      await tx.execute(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`);
      const again = await tx.execute(`SELECT 1 AS hit FROM "__twiggy_migrations" WHERE "name" = '${escaped}'`);
      if (extractRows(again).length > 0) return false; // another process applied it meanwhile
      for (const stmt of statements) {
        await tx.execute(stmt);
      }
      await tx.execute(`INSERT INTO "__twiggy_migrations" ("name") VALUES ('${escaped}')`);
      return true;
    });
    if (ran) newlyApplied.push(file);
  }
  return newlyApplied;
}

export async function createDb(opts?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
  migrate?: boolean;
}): Promise<DbHandle> {
  const databaseUrl = opts?.databaseUrl ?? process.env.DATABASE_URL;
  const isNeon = Boolean(databaseUrl && databaseUrl.trim().length > 0);
  // Skip redundant migration checks on Neon production cold starts; migrations run explicitly in `seed.ts`.
  const isNeonProd = isNeon && process.env.NODE_ENV === 'production';
  const shouldMigrate = opts?.migrate ?? !isNeonProd;

  if (isNeon && databaseUrl) {
    // Use neon-serverless Pool (WebSocket) so full ACID transactions work in production.
    // Short idleTimeoutMillis lets Neon free-tier compute auto-suspend cleanly when idle.
    const pool = new Pool({
      connectionString: databaseUrl.trim(),
      max: 5,
      idleTimeoutMillis: 10_000,
    });
    const db: AppDb = drizzleNeon(pool, { schema });
    if (shouldMigrate) {
      await ensureMigrated(db);
    }
    return {
      db,
      kind: 'neon',
      close: async () => {
        await pool.end();
      },
    };
  }

  // Lazy-import PGlite only when running locally or in tests so production bundles stay lean.
  const [{ PGlite }, { drizzle: drizzlePglite }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('drizzle-orm/pglite'),
  ]);
  const dataDir = opts?.pgliteDataDir ?? process.env.PGLITE_DATA_DIR ?? './pglite-data';
  const client =
    dataDir === 'memory://'
      ? new PGlite()
      : new PGlite(path.resolve(/*turbopackIgnore: true*/ process.cwd(), dataDir));
  await client.waitReady;
  const db: AppDb = drizzlePglite(client, { schema });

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
