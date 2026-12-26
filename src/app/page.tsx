/**
 * What: Home page: what Twiggy Genie does, a real entry into chat, the catalog's cuisines, how Genie
 *       protects the user, and (folded away) the developer endpoints.
 * Why: The previous page led with API routes; judges and users should first see the product.
 * Called by: Next.js App Router at /.
 */
import Link from 'next/link';
import { currentUser } from '@/components/SiteHeader';
import { HeroComposer } from '@/components/home/HeroComposer';
import { CATALOG_CUISINES, CuisineArt } from '@/components/home/CuisineArt';
import { GenieAvatar } from '@/components/brand/Brand';
import { Icon, type IconName } from '@/components/ui/Icon';
import { isEnabled } from '@/lib/flags';

const CUISINE_PROMPTS: Record<string, string> = {
  'South Indian': 'Show me South Indian places near me',
  'North Indian': 'Find North Indian food for dinner',
  Biryani: 'Find a good biryani within my budget',
  Chinese: 'Show me Chinese restaurants',
  'Street Food': 'Show me street food options',
  Healthy: 'Find something healthy and light',
  Seafood: 'Show me seafood restaurants',
  Desserts: 'Find desserts near me',
};

export default async function HomePage() {
  const user = await currentUser();
  const planner = isEnabled('planner');
  const groups = isEnabled('groups');
  const firstName = user?.name.split(/\s+/)[0];

  const features: Array<{ icon: IconName; title: string; body: string; href?: string; cta?: string }> = [
    { icon: 'leaf', title: 'Your diet, enforced', body: 'Veg, Jain, eggetarian and allergies are checked by the server on every add, preview and order, not just suggested.' },
    { icon: 'wallet', title: 'Budget-aware', body: 'Say "under ₹400" and Genie holds you to it; your default budget is a warning, an explicit cap is a hard limit.' },
    ...(planner ? [{ icon: 'plan' as IconName, title: 'Meal planner', body: 'Plan for a group in one sentence: portions, a total cap and everyone’s restrictions, with cheaper and faster alternatives.', href: user ? '/chat?plan=1' : '/signup', cta: 'Plan a meal' }] : []),
    ...(groups ? [{ icon: 'users' as IconName, title: 'Group orders', body: 'Share a link, let friends add requests and restrictions, then approve one version and import it into your cart.' }] : []),
    { icon: 'info', title: 'Explains itself', body: '“Why this?” shows the checks and search facts behind a preview; “What the assistant saw” shows the exact tool text.' },
    { icon: 'plug', title: 'Works in your assistant', body: 'The same cart and guardrails are available to Claude, Cursor or any MCP client through the /mcp endpoint.', href: '/connect', cta: 'Connect a client' },
  ];

  return (
    <main id="main" className="overflow-x-clip">
      {/* Hero */}
      <section className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pb-14 pt-10 sm:px-6 md:pt-16 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14 lg:pb-20">
        <div className="animate-rise">
          <p className="eyebrow">{firstName ? `Welcome back, ${firstName}` : 'Your AI food concierge'}</p>
          <h1 className="mt-3 font-display text-[2.5rem] font-extrabold leading-[1.05] tracking-tight text-fg sm:text-6xl">
            Good food.<br /><span className="bg-gradient-to-r from-brand-300 via-brand-400 to-brand-600 bg-clip-text text-transparent">Planned around you.</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            Tell Genie what you&apos;re craving. It finds food that fits your taste, budget and dietary needs, and it never places an order until you confirm.
          </p>
          <div className="mt-8 max-w-xl"><HeroComposer signedIn={!!user} /></div>
        </div>

        {/* Illustrative preview of the flow (no catalog data, no prices) */}
        <div className="relative mx-auto w-full max-w-md animate-rise [animation-delay:80ms] lg:max-w-none" aria-hidden="true">
          <div className="absolute -inset-6 rounded-[2rem] bg-gradient-to-br from-brand-500/15 via-transparent to-sky-500/10 blur-2xl" />
          <div className="surface-raised relative overflow-hidden p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5"><GenieAvatar size={34} /><div><p className="text-sm font-semibold text-fg">Genie</p><p className="text-[11px] text-subtle">How a request flows</p></div></div>
              <span className="chip text-[11px]">Illustration</span>
            </div>
            <div className="mt-4 ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-500 px-3.5 py-2 text-sm font-medium text-[#1a0d00]">Dinner for four under ₹1,600, one of us can&apos;t have dairy</div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {(['South Indian', 'North Indian', 'Biryani', 'Healthy'] as const).map((c) => (
                <div key={c} className="overflow-hidden rounded-xl ring-1 ring-white/10"><CuisineArt cuisine={c} className="aspect-square w-full" /></div>
              ))}
            </div>
            <ul className="mt-4 space-y-2 text-[13px]">
              {[
                ['users', '4 portions, one restaurant'],
                ['wallet', 'Total kept within ₹1,600'],
                ['leaf', 'Every dish checked against “no dairy” labels'],
                ['shield', 'Nothing is ordered until you confirm'],
              ].map(([icon, text]) => (
                <li key={text} className="flex items-center gap-2.5 rounded-xl bg-white/[0.03] px-3 py-2 text-muted">
                  <Icon name={icon as IconName} size={16} className="text-brand-300" /> {text}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Cuisines from the catalog */}
      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6" aria-labelledby="cuisines-h">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="cuisines-h" className="text-2xl font-bold text-fg sm:text-[1.75rem]">What are you in the mood for?</h2>
            <p className="mt-1.5 text-sm text-muted">The eight cuisines in our restaurant catalog. Pick one and Genie takes it from there.</p>
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:gap-4">
          {CATALOG_CUISINES.map((c) => (
            <Link key={c} href={user ? `/chat?q=${encodeURIComponent(CUISINE_PROMPTS[c])}` : '/signup'}
              className="group relative overflow-hidden rounded-2xl ring-1 ring-white/[0.07] transition hover:-translate-y-0.5 hover:ring-brand-400/50">
              <CuisineArt cuisine={c} className="aspect-[4/3] w-full transition duration-300 group-hover:scale-[1.04]" />
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-ink-950/95 via-ink-950/60 to-transparent px-3.5 pb-3 pt-8">
                <span className="font-display text-[15px] font-bold text-fg">{c}</span>
                <Icon name="arrow" size={16} className="text-brand-300 opacity-0 transition group-hover:opacity-100" />
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6" aria-labelledby="features-h">
        <h2 id="features-h" className="text-2xl font-bold text-fg sm:text-[1.75rem]">Smart where it matters. Strict where it counts.</h2>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4">
          {features.map((f) => (
            <div key={f.title} className="surface flex flex-col p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/10 text-brand-300 ring-1 ring-brand-400/20"><Icon name={f.icon} size={20} /></span>
              <h3 className="mt-4 text-base font-bold text-fg">{f.title}</h3>
              <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted">{f.body}</p>
              {f.href && <Link href={f.href} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-300 hover:text-brand-200">{f.cta}<Icon name="chevron" size={15} /></Link>}
            </div>
          ))}
        </div>
      </section>

      {/* Safety */}
      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6" aria-labelledby="safety-h">
        <div className="surface relative overflow-hidden p-6 sm:p-8">
          <div className="absolute -right-24 -top-24 h-64 w-64 rounded-full bg-brand-500/10 blur-3xl" />
          <h2 id="safety-h" className="relative text-xl font-bold text-fg sm:text-2xl">How every order stays in your hands</h2>
          <ol className="relative mt-6 grid gap-4 md:grid-cols-4">
            {[
              ['receipt', 'Preview first', 'Genie shows the exact dishes, total and checks before anything is ordered.'],
              ['check', 'You confirm', 'Only an explicit “yes” after that preview places the order, once.'],
              ['alert', 'Above ₹2,000', 'A second confirmation with the exact amount is required.'],
              ['shield', 'Untrusted text stays out', 'Restaurant-written descriptions are withheld from the AI to stop hidden instructions.'],
            ].map(([icon, title, body], i) => (
              <li key={title} className="flex gap-3">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-ink-800 text-sm font-bold text-brand-300 ring-1 ring-white/10">{i + 1}</span>
                <div><p className="flex items-center gap-1.5 font-semibold text-fg"><Icon name={icon as IconName} size={15} className="text-brand-300" />{title}</p><p className="mt-1 text-sm text-muted">{body}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Footer with developer references */}
      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-sm">
            <p className="font-display font-bold text-fg">Twiggy Genie</p>
            <p className="mt-1 text-sm text-subtle">Simulated food ordering built for India AI Open, Round 2. Orders and deliveries are simulated; no payment is taken.</p>
          </div>
          <details className="surface w-full max-w-md p-4 text-sm md:w-auto">
            <summary className="flex cursor-pointer items-center gap-2 font-semibold text-fg"><Icon name="plug" size={16} className="text-brand-300" />For developers and judges</summary>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
              {[['Remote MCP endpoint', 'POST /mcp'], ['Streaming chat', 'POST /api/chat'], ['Evaluation token', 'POST /api/eval/token'], ['Health check', 'GET /api/health']].map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd><code className="text-ok">{v}</code></dd></div>
              ))}
            </dl>
            <Link href="/connect" className="mt-3 inline-flex items-center gap-1 font-semibold text-brand-300">Connection guide<Icon name="chevron" size={15} /></Link>
          </details>
        </div>
      </footer>
    </main>
  );
}
