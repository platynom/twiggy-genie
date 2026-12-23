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
  expect(applied.at(-1)).toBe('0004_groups.sql');
  expect((await migrationStatus(db)).pending).toEqual([]);
});
