'use client';

/**
 * What: /connect page for minting/revoking MCP tokens and copying client configs.
 * Why: Gives one-click setup for MCP Inspector, Claude custom connectors, Cursor, and curl.
 * Called by: Next.js App Router at /connect.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';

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
    <div className="surface min-w-0 overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-fg">{title}</h3>
          <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
        </div>
        <button type="button" onClick={() => void onCopy()} aria-label={`Copy ${title}`}
          className={`flex h-8 flex-none items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ring-1 transition ${copied ? 'bg-ok/10 text-ok ring-ok/40' : 'bg-ink-800 text-muted ring-white/10 hover:text-fg'}`}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <pre className="mx-4 mb-4 mt-3 overflow-x-auto rounded-xl bg-ink-950 p-3 font-mono text-[12px] leading-relaxed text-emerald-200 ring-1 ring-white/[0.05] scroll-thin">{code}</pre>
    </div>
  );
}

const TOOLS: Array<[string, string]> = [
  ['search_restaurants', 'Find open restaurants by cuisine, diet, rating, price and delivery time.'],
  ['get_menu', 'A menu with each dish already checked against your diet and allergies.'],
  ['add_to_cart', 'Add, set or swap a dish; the server refuses anything your profile forbids.'],
  ['view_cart', 'The one server cart shared by every client on your account.'],
  ['preview_order', 'Exact total, ETA and a safety receipt; returns a single-use confirmation id.'],
  ['place_order', 'Places the previewed order once, with a second confirmation above ₹2,000.'],
  ['track_order', 'Simulated status: placed, accepted, preparing, on the way, delivered.'],
  ['cancel_order', 'Cancels while the restaurant has not started preparing.'],
];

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
    // A token revoked right after minting must not stay in the copy-ready configs below.
    const revoked = tokens.find((t) => t.id === id);
    if (revoked && mintedToken?.startsWith(revoked.token_prefix)) setMintedToken(null);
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

  const activeTokens = tokens.filter((t) => !t.revoked_at);
  const steps = [
    { n: 1, title: 'Sign in', body: 'Tokens act as your account, with your diet, allergies and budget.', done: !loading },
    { n: 2, title: 'Create a token', body: 'Shown once, stored hashed. Put it only in your client config.', done: Boolean(mintedToken) || activeTokens.length > 0 },
    { n: 3, title: 'Configure a client', body: 'Copy a ready-made config for Inspector, Claude or Cursor below.', done: false },
    { n: 4, title: 'Use the tools', body: 'Eight tools; the same guardrails as this website.', done: activeTokens.some((t) => t.last_used_at) },
  ];

  return (
    <main id="main" className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="max-w-3xl">
        <p className="eyebrow">Model Context Protocol</p>
        <h1 className="mt-2 font-display text-3xl font-bold text-fg sm:text-4xl">Connect an Assistant</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Twiggy Genie is also a remote MCP server. Claude, Cursor, MCP Inspector or your own LLM client can search, build a cart and order through the
          same eight tools this website uses, with the same server-side guardrails.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-ink-900 p-2 pl-3 ring-1 ring-white/[0.07]">
          <span className="text-xs text-subtle">Streamable HTTP endpoint</span>
          <code className="min-w-0 flex-1 truncate font-mono text-sm text-brand-200">{mcpUrl}</code>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(mcpUrl)} aria-label="Copy MCP endpoint URL" className="flex h-8 items-center gap-1.5 rounded-lg bg-ink-800 px-2.5 text-xs text-muted ring-1 ring-white/10 hover:text-fg"><Icon name="copy" size={14} />Copy</button>
        </div>
      </div>

      <ol className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Setup steps">
        {steps.map((st) => (
          <li key={st.n} className="surface flex gap-3 p-4">
            <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-full text-sm font-bold ring-1 ${st.done ? 'bg-ok/15 text-ok ring-ok/40' : 'bg-ink-800 text-brand-300 ring-white/10'}`}>
              {st.done ? <Icon name="check" size={15} strokeWidth={2.5} /> : st.n}
            </span>
            <div><p className="text-sm font-bold text-fg">{st.title}</p><p className="mt-0.5 text-xs leading-relaxed text-muted">{st.body}</p></div>
          </li>
        ))}
      </ol>

      {error && <p role="alert" className="mt-6 flex items-center gap-2 rounded-xl border border-bad/30 bg-bad/10 px-4 py-2.5 text-sm text-bad"><Icon name="alert" size={16} />{error}</p>}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_1.2fr]">
        <section className="surface p-5" aria-labelledby="tokens-h">
          <h2 id="tokens-h" className="flex items-center gap-2 text-base font-bold text-fg"><Icon name="key" size={17} className="text-brand-300" />Your access tokens</h2>
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <label className="min-w-[180px] flex-1"><span className="label">Token label</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="claude-desktop / cursor / inspector" className="field" />
            </label>
            <button type="button" onClick={() => void mintToken()} className="btn btn-primary h-[42px] px-4">Mint MCP Token</button>
          </div>
          {mintedToken && (
            <div className="mt-4 rounded-xl border border-ok/30 bg-ok/[0.07] p-3 text-xs animate-rise">
              <p className="font-semibold text-ok">New token created (shown ONCE only — copied into snippets below):</p>
              <div className="mt-1.5 flex items-start gap-2">
                <code className="block min-w-0 flex-1 break-all rounded-lg bg-ink-950 p-2 font-mono text-emerald-100">{mintedToken}</code>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(mintedToken)} aria-label="Copy token" className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-ink-800 text-muted hover:text-fg"><Icon name="copy" size={15} /></button>
              </div>
            </div>
          )}
          <h3 className="mt-5 text-[11px] font-bold uppercase tracking-wider text-subtle">Your Tokens</h3>
          {loading ? (
            <p className="mt-2 text-xs text-subtle">Loading tokens...</p>
          ) : tokens.length === 0 ? (
            <p className="mt-2 rounded-xl bg-white/[0.03] px-3 py-3 text-xs text-subtle">No tokens minted yet.</p>
          ) : (
            <ul className="mt-2 space-y-2 text-xs">
              {tokens.map((t) => (
                <li key={t.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5 ring-1 ring-white/[0.05] ${t.revoked_at ? 'bg-transparent opacity-60' : 'bg-white/[0.03]'}`}>
                  <div className="min-w-0">
                    <span className="font-medium text-fg">{t.label}</span>
                    <code className="ml-2 font-mono text-subtle">{t.token_prefix}…</code>
                    <span className={`chip ml-2 ${t.revoked_at ? '' : t.last_used_at ? 'border-ok/30 text-ok' : ''}`}>
                      {t.revoked_at ? 'revoked' : t.last_used_at ? 'active (used)' : 'active (unused)'}
                    </span>
                  </div>
                  {!t.revoked_at && (
                    <button type="button" onClick={() => void revokeToken(t.id)} className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-bad ring-1 ring-bad/30 hover:bg-bad/10">Revoke</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] text-subtle">&ldquo;Used&rdquo; means a client has called the server with that token; it is the only connection status shown here.</p>
        </section>

        <section className="surface p-5" aria-labelledby="tools-h">
          <h2 id="tools-h" className="flex items-center gap-2 text-base font-bold text-fg"><Icon name="plug" size={17} className="text-brand-300" />The eight tools</h2>
          <ul className="mt-3 divide-y divide-white/[0.05]">
            {TOOLS.map(([name, desc]) => (
              <li key={name} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-3">
                <code className="w-40 flex-none font-mono text-[12.5px] font-semibold text-brand-200">{name}</code>
                <span className="text-xs leading-relaxed text-muted">{desc}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-subtle">Each tool has typed input and output schemas; errors carry an error code and a next step for the model.</p>
        </section>
      </div>

      {cartSyncOn && (
        <section className="surface mt-6 border-sky-400/20 bg-gradient-to-br from-sky-500/[0.08] to-transparent p-5" aria-labelledby="continuity-heading">
          <h2 id="continuity-heading" className="flex items-center gap-2 text-base font-bold text-fg"><Icon name="cart" size={17} className="text-sky-300" />Try your cart in another assistant</h2>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-muted">
            One server cart per account. Connect Claude or Cursor to <code className="text-brand-200">{mcpUrl}</code> with a token
            from above (it goes only in your client&apos;s config, never in a prompt), add a dish there, then open the chat page:
            the cart appears within a few seconds. A change made elsewhere clears any earlier preview here, so a fresh
            preview is always needed before ordering.
          </p>
          <div className="mt-4 grid items-start gap-4 md:grid-cols-[1fr_auto]">
            <CopyBlock title="Starter prompt (paste into your assistant)" subtitle="Contains no token or link secrets."
              code={'Using Twiggy, find a vegetarian dosa under ₹400, add one to my cart, and show me the cart. Do not place the order.'} />
            <a href="/chat" className="btn btn-secondary h-11 px-4"><Icon name="cart" size={16} />Open my cart</a>
          </div>
        </section>
      )}

      <h2 className="mt-10 font-display text-xl font-bold text-fg">Client setup</h2>
      <p className="mt-1 text-sm text-muted">{mintedToken ? 'Your new token is already filled in below.' : 'Mint a token above and it will be filled in here.'}</p>
      <section className="mt-4 grid gap-4 md:grid-cols-2">
        <CopyBlock title="MCP Inspector" subtitle="Run `npx @modelcontextprotocol/inspector` and enter:" code={inspectorSnippet} />
        <CopyBlock title="Claude (Custom Connector)" subtitle="Add a custom connector with Request headers:" code={claudeSnippet} />
        <CopyBlock title="Cursor (.cursor/mcp.json)" subtitle="Add to your workspace or global Cursor MCP config:" code={cursorSnippet} />
        <CopyBlock title="Fresh Eval Token (cURL)" subtitle="Creates a fresh isolated test user & profile token:" code={curlSnippet} />
      </section>
    </main>
  );
}
