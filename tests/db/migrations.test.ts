import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createDb, ensureMigrated, extractRows, migrationStatus, type DbHandle } from '@/db/client';

const handles: DbHandle[] = [];
afterEach(async () => { while (handles.length) await handles.pop()!.close(); });
async function emptyDb() { const h = await createDb({ pgliteDataDir: 'memory://', migrate: false }); handles.push(h); return h.db; }
function dirWith(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}
const tableExists = async (db: Awaited<ReturnType<typeof emptyDb>>, t: string) =>
  extractRows<{ r: string | null }>(await db.execute(`SELECT to_regclass('public.${t}')::text AS r`))[0].r !== null;

it('a migration that fails part-way leaves no table behind and is not recorded; a fixed retry applies it', async () => {
  const db = await emptyDb();
  const dir = dirWith({
    '0001_ok.sql': 'CREATE TABLE a (id int);',
    '0002_bad.sql': 'CREATE TABLE b (id int);--> statement-breakpoint\nALTER TABLE missing_table ADD COLUMN x int;',
  });
  await expect(ensureMigrated(db, dir)).rejects.toBeTruthy();
  expect(await tableExists(db, 'a')).toBe(true);
  expect(await tableExists(db, 'b')).toBe(false); // rolled back with the failing statement
  expect(await migrationStatus(db, dir)).toMatchObject({ applied: ['0001_ok.sql'], pending: ['0002_bad.sql'] });
  fs.writeFileSync(path.join(dir, '0002_bad.sql'), 'CREATE TABLE b (id int);');
  expect(await ensureMigrated(db, dir)).toEqual(['0002_bad.sql']);
  expect(await ensureMigrated(db, dir)).toEqual([]); // idempotent
});

it('concurrent runs apply each file exactly once', async () => {
  const db = await emptyDb();
  const dir = dirWith({ '0001_a.sql': 'CREATE TABLE c (id int);', '0002_b.sql': 'CREATE TABLE d (id int);' });
  const [x, y] = await Promise.all([ensureMigrated(db, dir), ensureMigrated(db, dir)]);
  expect([...x, ...y].sort()).toEqual(['0001_a.sql', '0002_b.sql']);
  expect((await migrationStatus(db, dir)).pending).toEqual([]);
});

it('the real migrations apply cleanly to an empty database and report no pending files', async () => {
  const db = await emptyDb();
  const applied = await ensureMigrated(db);
  expect(applied.at(-1)).toBe('0006_spend_limits.sql');
  expect((await migrationStatus(db)).pending).toEqual([]);
});

it('0005 upgrades a populated 0004 database without touching existing rows, and a rerun is a no-op', async () => {
  const db = await emptyDb();
  const real = path.resolve(process.cwd(), 'drizzle');
  const upTo4 = dirWith(Object.fromEntries(fs.readdirSync(real).filter((f) => /^000[0-4]_.*\.sql$/.test(f)).map((f) => [f, fs.readFileSync(path.join(real, f), 'utf8')])));
  await ensureMigrated(db, upTo4);
  await db.execute(`INSERT INTO users (id, email, password_hash, name) VALUES ('u_old', 'old@example.test', 'x', 'Old')`);
  await db.execute(`INSERT INTO groups (id, owner_id, status, city, restaurant_id, planned_portions, cap_inr, revision, frozen_revision, expires_at, created_at, updated_at)
    VALUES ('grp_old', 'u_old', 'frozen', 'Bengaluru', NULL, 4, 900, 3, 3, now() + interval '1 day', now(), now())`);
  const before = extractRows(await db.execute(`SELECT id, status, planned_portions, cap_inr, revision, frozen_revision FROM groups`));
  expect(await ensureMigrated(db)).toEqual(['0005_review_bindings.sql', '0006_spend_limits.sql']);
  expect(extractRows(await db.execute(`SELECT id, status, planned_portions, cap_inr, revision, frozen_revision FROM groups`))).toEqual(before);
  const g = extractRows<{ frozen_snapshot: unknown; max_spice: unknown }>(await db.execute(`SELECT frozen_snapshot, max_spice FROM groups`))[0];
  expect(g).toEqual({ frozen_snapshot: null, max_spice: null }); // an old frozen group has no snapshot: apply asks for a fresh review
  expect(await ensureMigrated(db)).toEqual([]);
  expect((await migrationStatus(db)).pending).toEqual([]);
});

it('0006 adds spend_limits to a populated 0005 database without touching existing rows, and a rerun is a no-op', async () => {
  const db = await emptyDb();
  const real = path.resolve(process.cwd(), 'drizzle');
  const upTo5 = dirWith(Object.fromEntries(fs.readdirSync(real).filter((f) => /^000[0-5]_.*\.sql$/.test(f)).map((f) => [f, fs.readFileSync(path.join(real, f), 'utf8')])));
  await ensureMigrated(db, upTo5);
  await db.execute(`INSERT INTO users (id, email, password_hash, name) VALUES ('u5', 'u5@example.test', 'x', 'U5')`);
  await db.execute(`INSERT INTO cart_constraints (user_id, source, portions, cap_inr, diners, revision) VALUES ('u5', 'plan', 4, 1600, '[{"diet":"veg","allergens":[]}]', 2)`);
  const before = extractRows(await db.execute(`SELECT user_id, source, portions, cap_inr, revision FROM cart_constraints`));
  expect(await ensureMigrated(db)).toEqual(['0006_spend_limits.sql']);
  expect(extractRows(await db.execute(`SELECT user_id, source, portions, cap_inr, revision FROM cart_constraints`))).toEqual(before);
  expect(extractRows(await db.execute(`SELECT count(*)::int AS n FROM spend_limits`))[0]).toEqual({ n: 0 }); // no limit is invented for existing users
  expect(await ensureMigrated(db)).toEqual([]);
  expect((await migrationStatus(db)).pending).toEqual([]);
});
