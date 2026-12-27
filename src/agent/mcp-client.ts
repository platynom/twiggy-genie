/**
 * What: Official @modelcontextprotocol/sdk Streamable HTTP client wrapper for /mcp.
 * Why: Gives Genie timeout + single transient retry (never retrying place_order).
 * Called by: src/agent/loop.ts.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export interface McpCallResult {
  isError: boolean;
  data: unknown;
  rawText: string;
  durationMs: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /fetch failed|timeout|ECONNRESET|ETIMEDOUT|502|503|504/i.test(msg);
}

/**
 * Real MCP client wrapper used by the Genie agent to call our own `/mcp` endpoint
 * over Streamable HTTP with the user's Bearer token.
 * Enforces per-call timeout and 1 retry on transient failures (never retries `place_order`).
 */
export class TwiggyMcpClient {
  private client: Client;
  private transport: StreamableHTTPClientTransport;
  private connected = false;

  constructor(
    private readonly bearerToken: string,
    private readonly baseUrl: string = process.env.APP_BASE_URL ?? 'http://localhost:3000',
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
    private readonly turnSignal?: AbortSignal,
  ) {
    this.transport = new StreamableHTTPClientTransport(new URL(`${this.baseUrl}/mcp`), {
      fetch: turnSignal ? (url, init) => fetch(url, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, turnSignal]) : turnSignal,
      }) : undefined,
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
          // On a protected Vercel preview the agent's call to its own /mcp would be stopped by
          // Deployment Protection. Vercel exposes this secret only when the project owner has
          // created a "Protection Bypass for Automation"; without it nothing is sent.
          ...(process.env.VERCEL_AUTOMATION_BYPASS_SECRET
            ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
            : {}),
        },
      },
    });
    this.client = new Client({ name: 'twiggy-genie-agent', version: '0.1.0' });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.client.connect(this.transport);
    this.connected = true;
  }

  async close(): Promise<void> {
    if (!this.connected) return;
    await this.client.close();
    this.connected = false;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    await this.connect();
    const maxAttempts = ['search_restaurants', 'get_menu', 'view_cart', 'track_order'].includes(name) ? 2 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      this.turnSignal?.throwIfAborted();
      const start = Date.now();
      try {
        const res = await this.client.callTool({ name, arguments: args }, undefined, { timeout: this.timeoutMs, signal: this.turnSignal });
        const durationMs = Date.now() - start;
        const r = res as {
          isError?: boolean;
          structuredContent?: unknown;
          content?: Array<{ type?: string; text?: string }>;
        };
        const rawText = r.content?.[0]?.text ?? '';
        let parsed: unknown = r.structuredContent;
        if (parsed === undefined && rawText) {
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = rawText;
          }
        }
        return {
          isError: Boolean(r.isError),
          data: parsed,
          rawText,
          durationMs,
        };
      } catch (err) {
        lastError = err;
        if (!this.turnSignal?.aborted && attempt < maxAttempts && isTransientError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        throw err;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}
