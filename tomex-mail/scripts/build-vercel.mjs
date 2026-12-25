/** Packs the built web app and the bundled API into .vercel/output (Vercel's Build Output API, version 3). */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..'), out = join(root, '.vercel/output'), fn = join(out, 'functions/api.func');
const dist = join(root, 'web/dist');
if (!existsSync(dist)) throw new Error('Run "npm run build" first.');
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync(dist, join(out, 'static'), { recursive: true });

await build({
  root, configFile: false, logLevel: 'warn',
  ssr: { noExternal: true, external: ['@electric-sql/pglite', 'pg-native'] },
  build: { ssr: 'server/src/vercel.ts', outDir: fn, emptyOutDir: false, target: 'node22', minify: false, rolldownOptions: { output: { format: 'esm', entryFileNames: 'index.mjs', codeSplitting: false } } },
});
cpSync(join(root, 'server/src/db/migrations'), join(fn, 'migrations'), { recursive: true }); // only to check the database is up to date
writeFileSync(join(fn, 'package.json'), '{"type":"module"}');
writeFileSync(join(fn, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300 /* a 20 MB file on a slow line */ }));

// Browsers send files straight to storage, so pages must be allowed to reach it. Files come back through the API, which checks them.
const storage = process.env.S3_ENDPOINT ? ` ${new URL(process.env.S3_ENDPOINT).origin}` : '';
// The function sets these itself for the API; pages are served by the CDN and need them here.
const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'${storage}; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
writeFileSync(join(out, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '/api(?:/.*)?', dest: '/api' },
    { src: '/.*', headers: { 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000' }, continue: true },
    { src: '/assets/.*', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { handle: 'filesystem' },
    { src: '/.*', dest: '/index.html' },
  ],
}, null, 2));
console.log(`Vercel output ready (function ${(readFileSync(join(fn, 'index.mjs')).length / 1e6).toFixed(1)} MB).`);
