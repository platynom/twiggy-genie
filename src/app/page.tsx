/**
 * What: Home page: what Twiggy Genie does, a real entry into chat, the catalog's cuisines, how Genie
 *       protects the user, and (folded away) the developer endpoints.
 * Why: The previous page led with API routes; judges and users should first see the product.
 * Called by: Next.js App Router at /.
 */
import Link from 'next/link';
import { currentUser } from '@/components/SiteHeader';
import { HeroComposer } from '@/components/home/HeroComposer';
import { IntentLink } from '@/components/home/IntentLink';
import { Thali } from '@/components/home/Thali';
import { Icon, type IconName } from '@/components/ui/Icon';
import { isEnabled } from '@/lib/flags';


export default async function HomePage() {
  const user = await currentUser();
  const planner = isEnabled('planner');
  const groups = isEnabled('groups');
  const firstName = user?.name.split(/\s+/)[0];

  const features: Array<{ icon: IconName; title: string; body: string; href?: string; plan?: boolean; cta?: string }> = [
    { icon: 'leaf', title: 'Your diet, enforced', body: 'Veg, Jain, eggetarian and allergies are checked by the server on every add, preview and order, not just suggested.' },
    { icon: 'wallet', title: 'Budget-aware', body: 'Say "under ₹400" and Genie holds you to it; your default budget is a warning, an explicit cap is a hard limit.' },
    ...(planner ? [{ icon: 'plan' as IconName, title: 'Meal planner', body: 'Plan for a group in one sentence: portions, a total cap and everyone’s restrictions, with cheaper and faster alternatives.', plan: true, cta: 'Plan a meal' }] : []),
    ...(groups ? [{ icon: 'users' as IconName, title: 'Group orders', body: 'Share a link, let friends add requests and restrictions, then approve one version and import it into your cart.' }] : []),
    { icon: 'info', title: 'Explains itself', body: '“Why this?” shows the checks and search facts behind a preview; “What the assistant saw” shows the exact tool text.' },
    { icon: 'plug', title: 'Works in your assistant', body: 'The same cart and guardrails are available to Claude, Cursor or any MCP client through the /mcp endpoint.', href: '/connect', cta: 'Connect a client' },
  ];

  return (
    <main id="main" className="overflow-x-clip">
      {/* Hero: tap a bowl or type a craving */}
      <section className="relative bg-marigold text-maroon">
        <div className="awning" aria-hidden="true" />
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 pb-14 pt-8 sm:px-6 lg:min-h-[calc(100dvh-5rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-12 lg:pb-16 lg:pt-4">
          <div className="min-w-0">
            {firstName && <p className="text-base font-bold">Welcome back, {firstName}.</p>}
            <h1 className="show mt-2 text-[3.25rem] sm:text-[5rem] lg:text-[4.25rem] xl:text-[5.25rem] 2xl:text-[5.75rem]">Bhook lagi?<br /><span className="text-rani">Just tell Genie.</span></h1>
            <p className="mt-6 max-w-lg text-lg font-medium leading-relaxed">
              Say what you&apos;re hungry for, in English, Hinglish or Hindi. Genie finds food that fits your diet, allergies and budget, and never orders until you say yes.
            </p>
            <div className="mt-7 max-w-xl"><HeroComposer signedIn={!!user} /></div>
          </div>
          <div className="mx-auto w-full max-w-[min(38rem,calc(100dvh-9rem))] min-w-0 max-lg:max-w-[34rem]">
            <Thali interactive signedIn={!!user} />
            <p className="mt-6 text-center text-sm font-bold">Eight bowls, eight cuisines. Tap one to start.</p>
          </div>
        </div>
      </section>

      {/* What happens to a request: the bill */}
      <section className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-20 lg:py-28" aria-labelledby="safety-h">
        <div>
          <h2 id="safety-h" className="show text-4xl text-fg sm:text-6xl">No yes, no order.</h2>
          <ol className="mt-10 divide-y divide-white/10 border-y border-white/10">
            {[
              ['See it first', 'Genie shows the exact dishes, the total and every check before anything is ordered.'],
              ['Then say yes', 'Only a clear “yes” after that preview places the order, and only once.'],
              ['Above ₹2,000, say it twice', 'A big order needs a second yes with the exact amount.'],
            ].map(([title, body], i) => (
              <li key={title} className="grid grid-cols-[3rem_1fr] gap-x-4 py-5 sm:grid-cols-[4.5rem_1fr]">
                <span className="show text-4xl text-brand-500 sm:text-5xl">{i + 1}</span>
                <div><h3 className="text-lg font-bold text-fg">{title}</h3><p className="mt-1 max-w-lg text-[15px] leading-relaxed text-muted">{body}</p></div>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-xl text-sm leading-relaxed text-subtle">Descriptions written by restaurants are kept away from the AI, so hidden instructions in them can&apos;t place an order.</p>
        </div>
        <figure className="mx-auto w-full max-w-sm rotate-2 drop-shadow-[0_30px_40px_rgba(0,0,0,0.45)]">
          <div className="bill px-6 pt-7">
            <p className="show text-center text-3xl">Preview</p>
            <p className="mt-1 text-center text-sm">“Dinner for four under ₹1,600, one of us can&apos;t have dairy”</p>
            <ul className="mt-5 space-y-3 border-t-2 border-dashed border-maroon/30 pt-5 text-[15px] font-medium">
              {['4 portions from one restaurant', 'Total kept within ₹1,600', 'Every dish checked for dairy', 'Restaurant open right now'].map((t) => (
                <li key={t} className="flex items-center gap-3"><Icon name="check" size={18} strokeWidth={3} className="text-[#1f7a3d]" />{t}</li>
              ))}
            </ul>
            <p className="mx-auto mb-3 mt-7 w-fit -rotate-6 rounded-md border-[3px] border-rani px-4 py-1.5 font-display text-lg font-extrabold uppercase text-rani">Not ordered yet</p>
          </div>
          <figcaption className="sr-only">Illustration of an order preview waiting for confirmation</figcaption>
        </figure>
      </section>

      {/* Features */}
      <section className="bg-rani" aria-labelledby="features-h">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <h2 id="features-h" className="show max-w-3xl text-4xl text-fg sm:text-6xl">Fussy eaters, big groups, tight budgets.</h2>
          <div className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="flex flex-col">
                <Icon name={f.icon} size={30} className="text-marigold" strokeWidth={2} />
                <h3 className="mt-4 text-xl font-bold text-fg">{f.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-fg">{f.body}</p>
                {f.href && <Link href={f.href} className="mt-3 inline-flex w-fit items-center gap-1 text-[15px] font-bold text-fg underline decoration-marigold decoration-2 underline-offset-4 hover:decoration-fg">{f.cta}<Icon name="chevron" size={16} /></Link>}
                {f.plan && <IntentLink intent={{ kind: 'plan' }} signedIn={!!user} className="mt-3 inline-flex w-fit items-center gap-1 text-[15px] font-bold text-fg underline decoration-marigold decoration-2 underline-offset-4 hover:decoration-fg">{f.cta}<Icon name="chevron" size={16} /></IntentLink>}
              </div>
            ))}
          </div>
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
