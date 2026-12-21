import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PGlite loads WASM assets from disk; keep it external so Next.js doesn't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
};

export default nextConfig;
