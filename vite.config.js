import { defineConfig } from 'vite';
import { serviceWorker } from './build/swPlugin.js';

export default defineConfig({
  base: '/',
  plugins: [serviceWorker()],
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: true,
    chunkSizeWarningLimit: 800,
  },
  server: { host: true },
  preview: { host: true },
});
