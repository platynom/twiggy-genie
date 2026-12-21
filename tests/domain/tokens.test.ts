import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { createDb, type AppDb, type DbHandle } from '@/db/client';
import { apiTokens, profiles, users } from '@/db/schema';
import { createApiToken, getAuthFromBearer, sha256Hex } from '@/lib/auth';

let handle: DbHandle;
let db: AppDb;

beforeAll(async () => {
  handle = await createDb({ pgliteDataDir: 'memory://' });
  db = handle.db;
  await db.insert(users).values([
    { id: 'tok-u1', email: 'tok1@test.local', passwordHash: 'x', name: 'U1', isEvalUser: false },
    { id: 'tok-u2', email: 'tok2@test.local', passwordHash: 'x', name: 'U2', isEvalUser: false },
  ]);
  await db.insert(profiles).values([
    { userId: 'tok-u1', address: '', city: 'Bengaluru', diet: 'veg', allergens: [], defaultBudget: 500 },
    { userId: 'tok-u2', address: '', city: 'Bengaluru', diet: 'veg', allergens: [], defaultBudget: 500 },
  ]);
});

afterAll(async () => {
  await handle.close();
});

describe('MCP bearer token hashing & revocation', () => {
  it('stores only SHA-256 hash and blocks access immediately after revoke', async () => {
    const minted = await createApiToken(db, 'tok-u1', 'connect-test');
    const row = (await db.select().from(apiTokens).where(eq(apiTokens.id, minted.id)))[0];
    expect(row.tokenHash).toBe(sha256Hex(minted.token));
    expect(row.tokenHash).not.toBe(minted.token);

    // Works before revoke
    const before = await getAuthFromBearer(db, minted.token);
    expect(before?.user.id).toBe('tok-u1');

    // Cross-user revoke affects 0 rows
    const wrongUser = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, minted.id), eq(apiTokens.userId, 'tok-u2'), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id });
    expect(wrongUser).toHaveLength(0);
    expect((await getAuthFromBearer(db, minted.token))?.user.id).toBe('tok-u1');

    // Owning user revoke disables bearer token immediately
    const revoked = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, minted.id), eq(apiTokens.userId, 'tok-u1'), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id });
    expect(revoked).toHaveLength(1);
    expect(await getAuthFromBearer(db, minted.token)).toBeNull();
  });
});
