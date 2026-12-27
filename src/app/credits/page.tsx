/**
 * What: Photo credits: author, licence and source page for every dish photo.
 * Why: The Creative Commons licences ask for it.
 * Called by: Next.js App Router at /credits; linked under the chat's dish photos.
 */
import type { Metadata } from 'next';
import { DISH_PHOTOS } from '@/components/chat/dish-photos';

export const metadata: Metadata = { title: 'Photo credits' };

const LICENCE = (l: string) => l === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : `https://creativecommons.org/licenses/${l.slice(3).toLowerCase().replace(' ', '/')}/`;

export default function CreditsPage() {
  return (
    <main id="main" className="bright min-h-[calc(100dvh-3.5rem)]">
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <h1 className="show text-5xl text-rani">Photo credits</h1>
        <p className="mt-4 max-w-2xl text-fg">Dish photos come from Wikimedia Commons and show the kind of dish, not a particular restaurant&apos;s plate. Each was cropped and resized; share-alike photos stay under the licence listed.</p>
        <ul className="mt-8 divide-y divide-maroon/15">
          {DISH_PHOTOS.map((p) => (
            <li key={p.slug} className="grid gap-1 py-3 text-sm text-muted sm:grid-cols-[13rem_1fr_7rem] sm:gap-4">
              <a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.file.replace(/ /g, '_'))}`} className="font-bold text-rani underline underline-offset-2">{p.dish}</a>
              <span>{p.author === 'see source page' ? 'Author on the source page' : p.author}</span>
              <a href={LICENCE(p.license)} className="underline underline-offset-2">{p.license}</a>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
