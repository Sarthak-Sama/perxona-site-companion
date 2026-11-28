import { defineConfig } from 'vite';
import { resolve } from 'node:path';
// Lip-sync lab bundle (public/avatar-lab.html). Built after the operator by `npm run build`.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, '../public/sdk'),
    emptyOutDir: false,
    lib: { entry: resolve(import.meta.dirname, 'src/lab.ts'), name: 'PerxonaLab', formats: ['iife'], fileName: () => 'lab.js' },
    minify: true,
    sourcemap: true,
  },
});
