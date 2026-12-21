import nextEnv from '@next/env';

// `@next/env` is CommonJS; under `"type": "module"` in Node ESM, named imports throw.
// Using the default import ensures CLI scripts run identically under tsx and tsc.
nextEnv.loadEnvConfig(process.cwd());
