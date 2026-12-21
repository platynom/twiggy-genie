import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const env = { ...process.env };

// On Windows with Application Control blocking native @next/swc-win32-x64-msvc,
// fall back to the pinned pure-WASM @next/swc-wasm-nodejs package with --webpack.
// Next.js 16.5.3 has a pathToFileURL('@next/swc-wasm-nodejs') bug when resolving
// bare specifiers; setting NEXT_TEST_WASM_DIR passes the exact directory path.
if (process.platform === 'win32') {
  try {
    require('@next/swc-win32-x64-msvc');
  } catch {
    const wasmDir = path.resolve(process.cwd(), 'node_modules', '@next', 'swc-wasm-nodejs');
    env.NEXT_TEST_WASM_DIR = wasmDir;
    const cmd = args[0];
    if ((cmd === 'dev' || cmd === 'build') && !args.includes('--webpack')) {
      args.splice(1, 0, '--webpack');
    }
  }
}

const nextBin = require.resolve('next/dist/bin/next');
const child = spawn(process.execPath, [nextBin, ...args], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
