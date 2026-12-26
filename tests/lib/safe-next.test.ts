import { expect, it } from 'vitest';
import { safeNextPath } from '@/lib/safe-next';

it.each([
  ['?next=/groups/join', '/groups/join'],
  ['?next=/groups/grp_abc123XYZ', '/groups/grp_abc123XYZ'],
  ['?next=//evil.example', '/chat'],
  ['?next=https://evil.example/groups/join', '/chat'],
  ['?next=/groups/join%0d%0aSet-Cookie', '/chat'],
  ['?next=/api/tokens', '/chat'],
  ['', '/chat'],
])('%s -> %s', (search, expected) => expect(safeNextPath(search)).toBe(expected));
