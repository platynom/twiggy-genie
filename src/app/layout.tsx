/**
 * What: Root layout: brand fonts, metadata and the shared site header.
 * Why: One HTML shell for every page; the header knows the session on the server (no auth flicker).
 * Called by: Next.js App Router.
 */

import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { SiteHeader } from '@/components/SiteHeader';
import './globals.css';

const inter = localFont({
  src: '../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  variable: '--font-inter', weight: '100 900', display: 'swap',
});
const manrope = localFont({
  src: '../../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  variable: '--font-manrope', weight: '200 800', display: 'swap',
});

const rozha = localFont({
  src: '../../node_modules/@fontsource/rozha-one/files/rozha-one-latin-400-normal.woff2',
  variable: '--font-rozha', weight: '400', display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Twiggy Genie: food ordering, planned around you', template: '%s · Twiggy Genie' },
  description: 'Tell Genie what you are craving. It finds food that fits your taste, budget and diet, and never orders without your confirmation. Also available to any MCP client at /mcp.',
};

export const viewport: Viewport = { themeColor: '#1a0610', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable} ${rozha.variable}`}>
      <body className="min-h-dvh font-sans text-fg antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-ink-800 focus:px-3 focus:py-2">Skip to content</a>
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
