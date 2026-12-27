import { afterEach, expect, it, vi } from 'vitest';
import { TwiggyMcpClient } from '@/agent/mcp-client';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function headersSent(): Promise<Headers> {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('stop'));
  const client = new TwiggyMcpClient('tok', 'https://preview.example');
  await client.connect().catch(() => undefined);
  const init = fetchSpy.mock.calls[0][1] as RequestInit;
  return new Headers(init.headers);
}

it('sends the Vercel protection-bypass header only when the project provides the secret', async () => {
  vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', '');
  const plain = await headersSent();
  expect(plain.get('x-vercel-protection-bypass')).toBeNull();
  expect(plain.get('authorization')).toBe('Bearer tok');
  vi.restoreAllMocks();
  vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', 'test-secret');
  const bypass = await headersSent();
  expect(bypass.get('x-vercel-protection-bypass')).toBe('test-secret');
});
