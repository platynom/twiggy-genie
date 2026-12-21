/**
 * What: ESM-safe wrapper around @next/env loadEnvConfig for standalone scripts.
 * Why: Works around @next/env named-export crash under Node 24 "type": "module".
 * Called by: scripts/check-llm.ts, scripts/eval.ts, scripts/external-eval.ts.
 */

import nextEnv from '@next/env';

// `@next/env` is CommonJS; under `"type": "module"` in Node ESM, named imports throw.
// Using the default import ensures CLI scripts run identically under tsx and tsc.
nextEnv.loadEnvConfig(process.cwd());
