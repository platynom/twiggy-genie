'use client';

/**
 * What: /connect page for minting/revoking MCP tokens and copying client configs.
 * Why: Gives one-click setup for MCP Inspector, Claude custom connectors, Cursor, and curl.
 * Called by: Next.js App Router at /connect.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NavBar } from '@/components/NavBar';

interface TokenMeta {
  id: string;
  label: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

function CopyBlock({ title, subtitle, code }: { title: string; subtitle: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => void onCopy()}
          className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-amber-400"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-emerald-200">
        {code}
      </pre>
    </div>
  );
}

export default function ConnectPage() {
  const router = useRouter();
  const [origin, setOrigin] = useState('http://localhost:3000');
  const [tokens, setTokens] = useState<TokenMeta[]>([]);
  const [label, setLabel] = useState('claude-desktop');
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [cartSyncOn, setCartSyncOn] = useState(false);

  async function refreshTokens() {
    const res = await fetch('/api/tokens');
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as { tokens: TokenMeta[] };
      setTokens(data.tokens ?? []);
    }
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    (async () => {
      if (typeof window !== 'undefined') setOrigin(window.location.origin);
      void fetch('/api/flags').then(async (r) => r.ok && setCartSyncOn(((await r.json()) as { cartSync?: boolean }).cartSync === true)).catch(() => undefined);
      const res = await fetch('/api/tokens');
      if (!active) return;
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { tokens: TokenMeta[] };
        if (active) setTokens(data.tokens ?? []);
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [router]);

  async function mintToken() {
    setError(null);
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: label.trim() || 'mcp-client' }),
    });
    const data = (await res.json()) as { token?: string; message?: string };
    if (!res.ok) {
      setError(data.message ?? 'Failed to mint token');
      return;
    }
    setMintedToken(data.token ?? null);
    await refreshTokens();
  }

  async function revokeToken(id: string) {
    setError(null);
    const res = await fetch(`/api/tokens/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = (await res.json()) as { message?: string };
      setError(data.message ?? 'Failed to revoke token');
      return;
    }
    await refreshTokens();
  }

  const displayToken = mintedToken ?? '<YOUR_TOKEN>';
  const mcpUrl = `${origin}/mcp`;

  const inspectorSnippet = `Transport: Streamable HTTP
URL: ${mcpUrl}
Header Name: Authorization
Header Value: Bearer ${displayToken}`;

  const claudeSnippet = `Settings -> Connectors -> Add custom connector
Remote MCP server URL: ${mcpUrl}
Request headers:
  Authorization: Bearer ${displayToken}`;

  const cursorSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2,
  );

  const curlSnippet = `curl -X POST ${origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-10">
        <div>
          <h1 className="text-2xl font-bold text-white">Connect an Assistant</h1>
          <p className="mt-1 text-sm text-slate-400">
            Mint or revoke per-user Bearer tokens for Twiggy&apos;s remote Streamable HTTP MCP server at{' '}
            <code className="text-amber-300">{mcpUrl}</code>. Tokens are stored SHA-256 hashed and shown once only.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-2.5 text-sm text-red-200">
            {error}
          </div>
        )}

        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-1 min-w-[200px] flex-col gap-1 text-sm">
              <span className="text-slate-300">Token label</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="claude-desktop / cursor / inspector"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-amber-400"
              />
            </label>
            <button
              type="button"
              onClick={() => void mintToken()}
              className="rounded-lg bg-amber-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
            >
              Mint MCP Token
            </button>
          </div>

          {mintedToken && (
            <div className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-950/40 p-3 text-xs">
              <p className="font-semibold text-emerald-300">
                New token created (shown ONCE only — copied into snippets below):
              </p>
              <code className="mt-1 block break-all rounded bg-slate-950 p-2 text-emerald-200">
                {mintedToken}
              </code>
            </div>
          )}

          <div className="mt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Your Tokens
            </h2>
            {loading ? (
              <p className="mt-2 text-xs text-slate-500">Loading tokens...</p>
            ) : tokens.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No tokens minted yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60 text-xs">
                {tokens.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div>
                      <span className="font-medium text-slate-200">{t.label}</span>
                      <code className="ml-2 text-slate-400">{t.token_prefix}…</code>
                      <span className="ml-2 text-slate-500">
                        {t.revoked_at
                          ? 'revoked'
                          : t.last_used_at
                            ? 'active (used)'
                            : 'active (unused)'}
                      </span>
                    </div>
                    {!t.revoked_at && (
                      <button
                        type="button"
                        onClick={() => void revokeToken(t.id)}
                        className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] text-red-300 hover:bg-red-950/60"
                      >
                        Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {cartSyncOn && (
          <section className="rounded-xl border border-sky-800/60 bg-sky-950/30 p-6" aria-labelledby="continuity-heading">
            <h2 id="continuity-heading" className="text-sm font-semibold text-white">Try your cart in another assistant</h2>
            <p className="mt-1 text-xs text-slate-300">
              One server cart per account. Connect Claude or Cursor to <code className="text-amber-300">{mcpUrl}</code> with a token
              from above (it goes only in your client&apos;s config, never in a prompt), add a dish there, then open the chat page:
              the cart appears within a few seconds. A change made elsewhere clears any earlier preview here, so a fresh
              preview is always needed before ordering.
            </p>
            <CopyBlock
              title="Starter prompt (paste into your assistant)"
              subtitle="Contains no token or link secrets."
              code={'Using Twiggy, find a vegetarian dosa under ₹400, add one to my cart, and show me the cart. Do not place the order.'}
            />
            <a href="/chat" className="mt-3 inline-block rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400">
              Open my cart
            </a>
          </section>
        )}

        <section className="grid gap-4 md:grid-cols-2">
          <CopyBlock
            title="MCP Inspector"
            subtitle="Run `npx @modelcontextprotocol/inspector` and enter:"
            code={inspectorSnippet}
          />
          <CopyBlock
            title="Claude (Custom Connector)"
            subtitle="Add a custom connector with Request headers:"
            code={claudeSnippet}
          />
          <CopyBlock
            title="Cursor (.cursor/mcp.json)"
            subtitle="Add to your workspace or global Cursor MCP config:"
            code={cursorSnippet}
          />
          <CopyBlock
            title="Fresh Eval Token (cURL)"
            subtitle="Creates a fresh isolated test user & profile token:"
            code={curlSnippet}
          />
        </section>
      </main>
    </div>
  );
}
