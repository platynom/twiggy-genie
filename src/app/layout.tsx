/**
 * What: Root Next.js layout configuring page metadata and global Tailwind styles.
 * Why: Provides the shared HTML shell across all Twiggy Genie pages.
 * Called by: Next.js App Router.
 */

import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie',
  description: 'Guardrailed food ordering commerce API, remote MCP server, and AI ordering agent.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
