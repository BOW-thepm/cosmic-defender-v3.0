// Vite plugin: writes dist/sw.js with the list of built files and a version
// derived from their content hashes (see build/sw-template.js).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sw-template.js');

export function serviceWorker() {
  return {
    name: 'cd-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter(f => !f.endsWith('.map') && f !== 'sw.js').sort();
      const hash = createHash('sha256');
      for (const f of files) {
        const o = bundle[f];
        hash.update(f); hash.update(o.type === 'chunk' ? o.code : typeof o.source === 'string' ? o.source : Buffer.from(o.source));
      }
      const version = hash.digest('hex').slice(0, 12);
      const urls = ['/index.html', ...files.filter(f => f !== 'index.html').map(f => '/' + f)];
      const code = readFileSync(TEMPLATE, 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('= __PRECACHE__;', '= ' + JSON.stringify(urls) + ';');
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: code });
    },
  };
}
