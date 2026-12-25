/** Runs a personal Tomex on this computer, for this computer only. Its data stays in .data/personal. Usage: npm run personal */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
if (!existsSync(join(root, 'web/dist/index.html'))) {
  const built = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (built.status) process.exit(built.status ?? 1);
}
process.env.TOMEX_MODE = 'personal';
process.env.HOST = '127.0.0.1'; // nothing else on the network can open it
process.env.DATA_DIR ??= join(root, '.data/personal');
await import('../server/src/main.ts');
console.log(`\nTomex is ready. Open http://localhost:${process.env.PORT ?? 4000}\nTo stop it, press Ctrl and C here.\n`);
