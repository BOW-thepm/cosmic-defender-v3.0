import { defineConfig, loadEnv } from 'vite';
import { serviceWorker } from './build/swPlugin.js';
import { csp } from './build/cspPlugin.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const relay = process.env.VITE_RELAY_URL || env.VITE_RELAY_URL || '';
  // Phase 2.2b: the hidden Sortie prototype (?sortie=1) exists only on the dev server, in builds
  // made with VITE_SORTIE=1, and in Vercel preview builds. Production builds leave it out entirely.
  const sortie = mode !== 'production' || (process.env.VITE_SORTIE || env.VITE_SORTIE) === '1' || process.env.VERCEL_ENV === 'preview';
  return {
    base: '/',
    define: { __SORTIE__: JSON.stringify(sortie) },
    plugins: [csp(relay), serviceWorker()],
    build: {
      outDir: 'dist',
      target: 'es2020',
      sourcemap: true,
      chunkSizeWarningLimit: 800,
      rollupOptions: {
        input: { main: 'index.html', controller: 'controller.html' },
      },
    },
    server: { host: true },
    preview: { host: true },
  };
});
