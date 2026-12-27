// Runs the repo's unchanged scorers (bundled) inside a browser tab on an in-memory file system.
window.__score = async ({ base, captureText, captureName, baselineName, v2src, v3src }) => {
  const get = async (p) => { const r = await fetch(base + p); if (!r.ok) throw new Error('fetch ' + p + ' ' + r.status); return r.text(); };
  const FS = globalThis.__FS = {}; for (const f of ['restaurants.json', 'dishes.json', 'intents.json']) FS['data/' + f] = await get('data/' + f);
  FS['evals/baseline.json'] = '[]'; FS[captureName] = captureText; if (baselineName) FS[baselineName] = await get(baselineName);
  const run = async (src, argv, want) => { const logs = []; const oc = { log: console.log, warn: console.warn, error: console.error };
    for (const k of Object.keys(oc)) console[k] = (...a) => logs.push(a.join(' '));
    let exit = null; const before = new Set(Object.keys(FS));
    globalThis.process = { env: {}, argv: ['node', 'x', ...argv], cwd: () => '/app', exit: (c) => { exit = c; }, stdout: { write: (s) => logs.push(s) }, on: () => {} };
    try { (0, eval)(src); for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 100)); const f = Object.keys(FS).find(k => !before.has(k) && k.includes(want)); if (f && (want !== 'real-replay' || JSON.parse(FS[f]).run_status !== 'PENDING') || exit) return { file: f, exit, logs }; } return { file: null, exit, logs }; }
    finally { Object.assign(console, oc); } };
  const a = await run(v2src, ['--replay', captureName], 'real-replay'); if (!a.file) return { stage: 'v2', ...a, logs: a.logs.slice(-6) };
  const b = await run(v3src, ['--capture', captureName, '--strict', a.file, ...(baselineName ? ['--baseline', baselineName] : [])], 'real-behaviour');
  window.__reports = { v2: FS[a.file], v3: b.file && FS[b.file], v2name: a.file, v3name: b.file };
  return { v2name: a.file, v2exit: a.exit, v3name: b.file, v3exit: b.exit, v3logs: b.logs.slice(-4) };
};
