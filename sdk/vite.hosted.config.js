import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, '../public/hosted-demo'),
    emptyOutDir: false,
    lib: { entry: resolve(import.meta.dirname, 'src/hosted.ts'), name: 'PerxonaHosted', formats: ['iife'], fileName: () => 'app.js' },
  },
});
