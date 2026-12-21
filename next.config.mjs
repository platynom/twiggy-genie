/** @type {import('next').NextConfig} */
const nextConfig = {
  // PGlite loads WASM assets from disk; keep it external so Next.js doesn't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
  outputFileTracingIncludes: {
    '/api/**': ['./drizzle/**/*'],
    '/mcp': ['./drizzle/**/*'],
  },
  // Scope single-worker build strictly to Windows WASM fallback runs so Linux/Vercel keep parallelism.
  ...(process.env.NEXT_TEST_WASM_DIR ? { experimental: { cpus: 1 } } : {}),
};

export default nextConfig;
