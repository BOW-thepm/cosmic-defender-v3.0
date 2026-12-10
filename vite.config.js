import { defineConfig, loadEnv } from 'vite';
import { serviceWorker } from './build/swPlugin.js';
import { csp } from './build/cspPlugin.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const relay = process.env.VITE_RELAY_URL || env.VITE_RELAY_URL || '';
  return {
    base: '/',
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
