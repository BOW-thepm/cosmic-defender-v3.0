// Phase 2.3b device test: build the game with the hidden Sortie prototype (as a Vercel preview build
// would, VITE_SORTIE=1) and serve the built files to phones on the same Wi-Fi network.
//
//   npm run lan          (or: node scripts/serve-lan.mjs [port])
//
// Serves the static build only (no dev server, no hot reload) on your local network, not the internet.
// Stop it with Ctrl+C when you are done. Do not run it on public or shared Wi-Fi.
import { execFileSync, spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const port = Number(process.argv[2] || 4173), outDir = 'dist-lan';

console.log('Building the game with the Sortie prototype (VITE_SORTIE=1)…');
execFileSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'],
  { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SORTIE: '1', VERCEL_ENV: '' } });

const ips = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
const srv = spawn(process.execPath, [vite, 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '0.0.0.0'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
srv.on('exit', code => { if (code) console.error(`\nThe server stopped (exit ${code}). Is port ${port} already in use? Try: npm run lan -- ${port + 1}`); process.exit(code || 0); });

setTimeout(() => {
  if (!ips.length) console.log('\nNo network address found: is this computer on Wi-Fi?');
  for (const ip of ips) {
    const u = `http://${ip}:${port}/?sortie=1&perf=1`;
    console.log(`\nOn the iPhone (same Wi-Fi), open in Safari — address ${ip}:`);
    console.log(`  A  cockpit on   ${u}`);
    console.log(`  B  cockpit off  ${u}&cockpit=off`);
  }
  console.log('\nRun A and B once in landscape and once in portrait (reload the page between runs).');
  console.log('Press Ctrl+C here to stop serving.');
}, 1500);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { srv.kill(); process.exit(0); });
