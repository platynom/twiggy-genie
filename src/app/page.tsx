export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-16">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
          India AI Open · Round 2
        </p>
        <h1 className="mt-2 text-4xl font-bold tracking-tight text-white">Twiggy Genie</h1>
        <p className="mt-3 text-slate-300">
          Backend Commerce API, stateless Streamable HTTP MCP server at{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-300">/mcp</code>, and
          code-enforced dietary, allergen, budget, and prompt-injection guardrails.
        </p>
      </div>

      <section className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Health check</span>
          <code className="text-emerald-300">GET /api/health</code>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Eval token contract</span>
          <code className="text-emerald-300">POST /api/eval/token</code>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Remote MCP endpoint</span>
          <code className="text-emerald-300">POST /mcp</code>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Genie web chat UI</span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
            Phase 6 pending
          </span>
        </div>
      </section>
    </main>
  );
}
