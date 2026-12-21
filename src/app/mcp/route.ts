/**
 * What: Remote stateless Streamable HTTP MCP endpoint at exact path /mcp.
 * Why: Enforces Bearer auth (401), per-IP rate limiting, CORS headers, and delegates to createMcpServer.
 * Called by: External MCP clients, Genie internal MCP client, Inspector CLI, red-team suite.
 */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { getDb } from '@/db/client';
import { requireBearerAuth } from '@/lib/auth';
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit';
import { createMcpServer } from '@/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, mcp-session-id, mcp-protocol-version',
  'Access-Control-Expose-Headers': 'mcp-session-id',
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  const limit = Number(process.env.RATE_LIMIT_MCP_PER_MIN ?? 300);
  const rl = checkRateLimit('mcp', getClientIp(req), limit);
  if (!rl.allowed) {
    return rateLimitResponse(rl, CORS_HEADERS);
  }

  const auth = await requireBearerAuth(req);
  if (!auth) {
    return new Response(
      JSON.stringify({
        error_code: 'UNAUTHORIZED',
        message: 'Missing or invalid Bearer token.',
        next_step: 'Obtain a token from POST /api/eval/token or POST /api/tokens and send Authorization: Bearer <token>.',
      }),
      {
        status: 401,
        headers: {
          'Content-Type': 'application/json',
          'WWW-Authenticate': 'Bearer realm="twiggy-genie-mcp"',
          ...CORS_HEADERS,
        },
      },
    );
  }

  const allowTtlOverride =
    process.env.NODE_ENV !== 'production' && process.env.ALLOW_TEST_TTL_OVERRIDE === 'true';
  const rawTtl = allowTtlOverride ? req.headers.get('x-test-preview-ttl-ms') : null;
  const parsedTtl = rawTtl !== null ? Number(rawTtl) : undefined;
  const testPreviewTtlMs =
    parsedTtl !== undefined && Number.isFinite(parsedTtl) ? parsedTtl : undefined;

  const db = await getDb();
  const server = createMcpServer(auth, db, { testPreviewTtlMs });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    return withCors(response);
  } finally {
    await server.close();
  }
}

export async function GET() {
  return new Response(
    JSON.stringify({
      error_code: 'METHOD_NOT_ALLOWED',
      message: 'This MCP server runs in stateless Streamable HTTP mode. Use POST /mcp.',
      next_step: 'Configure your MCP client with Streamable HTTP transport pointing to POST /mcp.',
    }),
    {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS', ...CORS_HEADERS },
    },
  );
}

export async function DELETE() {
  return new Response(
    JSON.stringify({
      error_code: 'METHOD_NOT_ALLOWED',
      message: 'Stateless MCP server does not hold server-side sessions to delete.',
      next_step: 'Send tool calls directly via POST /mcp.',
    }),
    {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS', ...CORS_HEADERS },
    },
  );
}
