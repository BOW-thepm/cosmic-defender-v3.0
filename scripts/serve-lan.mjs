// Phase 2.3b device test: build the game with the hidden Sortie prototype (as a Vercel preview build
// would, VITE_SORTIE=1) and serve the built files to phones on the same Wi-Fi network.
//
//   npm run lan          (or: node scripts/serve-lan.mjs [port] [seed])
//
// The links fix the mission seed (&seed=) and let the autopilot fly (&autopilot=1), so every run
// simulates exactly the same mission and only the cockpit mode differs. Run them in the printed
// alternating order (OFF, ON, ON, OFF) so warm-up and heat affect both modes alike.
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
const seed = /^\d{1,9}$/.test(process.argv[3] || '') ? process.argv[3] : '4242';

console.log('Building the game with the Sortie prototype (VITE_SORTIE=1)…');
execFileSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'],
  { cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SORTIE: '1', VERCEL_ENV: '' } });

const ips = Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
const srv = spawn(process.execPath, [vite, 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '0.0.0.0'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
srv.on('exit', code => { if (code) console.error(`\nThe server stopped (exit ${code}). Is port ${port} already in use? Try: npm run lan -- ${port + 1}`); process.exit(code || 0); });

setTimeout(() => {
  if (!ips.length) console.log('\nNo network address found: is this computer on Wi-Fi?');
  for (const ip of ips) {
    const u = `http://${ip}:${port}/?sortie=1&perf=1&autopilot=1&seed=${seed}&ship=viper`;
    console.log(`\nOn the iPhone (same Wi-Fi), open in Safari — address ${ip}, seed ${seed}:`);
    console.log(`  ON      ${u}&cockpit=on`);
    console.log(`  OFF     ${u}&cockpit=off`);
    console.log(`  LEGACY  ${u}&cockpit=legacy   (optional reference: the old 2D canopy)`);
  }
  console.log('\nPer orientation run four tests in this order: 1 OFF, 2 ON, 3 ON, 4 OFF.');
  console.log('Each run: open the link, RUN 60 s TEST, LAUNCH, put the phone down (the autopilot flies),');
  console.log('wait for RESULT, copy the JSON, then close the tab and wait 1 minute before the next link.');
  console.log('All four results should show the same "seed" and the same "check" hash.');
  console.log('Press Ctrl+C here to stop serving.');
}, 1500);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { srv.kill(); process.exit(0); });
