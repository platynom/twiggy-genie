/**
 * What: Landing page introducing Twiggy Genie, live MCP endpoint, and entry links.
 * Why: Provides quick navigation to /signup, /login, /connect, and /chat.
 * Called by: Next.js App Router at /.
 */

import Link from 'next/link';
import { NavBar } from '@/components/NavBar';

export default function HomePage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-16">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
            India AI Open · Round 2
          </p>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-white">
            Twiggy Genie
          </h1>
          <p className="mt-3 max-w-2xl text-slate-300">
            Guardrailed food-ordering commerce API, stateless Streamable HTTP MCP server at{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-300">/mcp</code>,
            and Genie — a streaming AI ordering agent using the exact same MCP tools with
            code-enforced diet, allergen, budget, confirmation, and prompt-injection safety.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/chat"
            className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Open Genie Chat
          </Link>
          <Link
            href="/signup"
            className="rounded-lg border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Create Account
          </Link>
          <Link
            href="/connect"
            className="rounded-lg border border-slate-700 bg-slate-900 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            Connect an Assistant
          </Link>
          <Link
            href="/profile"
            className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            Profile
          </Link>
        </div>

        <section className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-sm sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Health check</span>
            <code className="text-emerald-300">GET /api/health</code>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Eval token contract</span>
            <code className="text-emerald-300">POST /api/eval/token</code>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Remote MCP endpoint</span>
            <code className="text-emerald-300">POST /mcp</code>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Streaming chat API</span>
            <code className="text-emerald-300">POST /api/chat</code>
          </div>
        </section>
      </main>
    </div>
  );
}
