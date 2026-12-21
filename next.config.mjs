/** @type {import('next').NextConfig} */
const nextConfig = {
  // PGlite loads WASM assets from disk; keep it external so Next.js doesn't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
};

export default nextConfig;
